// SCREEN 2 — BG Remove (bulk background removal)
// Upload up to 50 product photos. Background removal runs automatically, one after another.
// Each finished cutout can be saved as a transparent PNG, cleaned up in the cutout editor,
// or sent to the Resize screen.

const ProductionGenerator = ({ onGoto }) => {
  const { useState, useEffect, useRef, useCallback, useMemo } = React;

  // Items — array of photos. Each item:
  //   { id, name, src, w, h, cutout?, bgProgress?, bgError?, manualSrc?, cutoutEdited? }
  const [items, setItems] = useState([]);
  const itemsRef = useRef([]);
  const [activeId, setActiveId] = useState(null);

  // Queued jobs need a synchronous snapshot. Reading a local variable assigned
  // inside a setItems updater races React and can make a newly uploaded photo
  // appear to process forever without ever reaching the worker.
  useEffect(() => { itemsRef.current = items; }, [items]);
  const [selection, setSelection] = useState(new Set());     // multi-select of item ids
  const [sendingToResize, setSendingToResize] = useState(false);

  const [showEditor, setShowEditor] = useState(false);
  const [menuOpenId, setMenuOpenId] = useState(null);         // which card's "…" menu is open
  const [notice, setNotice] = useState('');
  const [savingAll, setSavingAll] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef(null);

  const activeItem = items.find(it => it.id === activeId) || null;

  // Preload BG-removal model once
  useEffect(() => {
    if (window.WPBGRemoval) window.WPBGRemoval.preload();
  }, []);




  // === Item patching helpers ===
  const patchItem = useCallback((id, delta) => {
    setItems(prev => prev.map(it => it.id === id ? (typeof delta === 'function' ? delta(it) : { ...it, ...delta }) : it));
  }, []);

  // Setup a per-item progress listener bridge — the WPBGRemoval singleton only
  // has one listener, so we attach it once and route progress to whichever item
  // is currently being processed. We stash the "currently processing id" here.
  const currentJobItemId = useRef(null);
  useEffect(() => {
    if (!window.WPBGRemoval) return;
    window.WPBGRemoval.setProgressListener((p) => {
      const id = currentJobItemId.current;
      if (!id) return;
      patchItem(id, { bgProgress: p });
    });
  }, [patchItem]);

  // === Ingest files ===
  const readFileAsDataURL = (file) => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = (e) => res(e.target.result);
    r.onerror = rej;
    r.readAsDataURL(file);
  });

  const dimensionsFromSrc = (src) => new Promise((res) => {
    const i = new Image();
    i.onload = () => res({ w: i.naturalWidth, h: i.naturalHeight });
    i.onerror = () => res({ w: 0, h: 0 });
    i.src = src;
  });

  // Sequential job queue for BG removal (worker is single-threaded per model instance)
  const queueRef = useRef(Promise.resolve());
  const enqueueBgRemoval = (id, fallbackItem = null, batchMode = false) => {
    queueRef.current = queueRef.current.then(async () => {
      // Use the synchronized ref rather than reading state through an updater
      // and immediately consuming the not-yet-assigned local variable.
      const cur = itemsRef.current.find(it => it.id === id) || fallbackItem;
      if (!cur || !(cur.manualSrc || cur.src) || cur.cutout) return;

      currentJobItemId.current = id;
      patchItem(id, { bgProgress: { key:'queued', percent:0 }, bgError: null });
      try {
        const transparent = await window.WPBGRemoval.removeBackground(cur.manualSrc || cur.src, { batch:batchMode || cur.batchUpload === true });
        patchItem(id, { cutout: transparent, bgProgress: { key:'done', percent:100 }, cutoutMethod:'bg-remove' });
      } catch (e) {
        patchItem(id, { bgError: e.message || String(e), bgProgress: null });
      } finally {
        if (currentJobItemId.current === id) currentJobItemId.current = null;
        // Let the browser release the previous photo's temporary bitmap before
        // the next queued background-removal job begins.
        await new Promise(resolve => setTimeout(resolve, 180));
      }
    });
  };

  const ingestFiles = async (fileList) => {
    if (!fileList || !fileList.length) return;
    const files = Array.from(fileList).filter(f => /^image\//.test(f.type)).slice(0, 50);
    const now = Date.now();

    // Read + measure each file first, then push them in as a batch
    const prepared = await Promise.all(files.map(async (f, i) => {
      // Blob URLs keep the original photo outside the JavaScript string heap.
      // This is much lighter than a full base64 copy during a mobile batch.
      const src = URL.createObjectURL(f);
      const dim = await dimensionsFromSrc(src);
      return {
        id: `it_${now}_${i}_${Math.random().toString(36).slice(2,7)}`,
        name: f.name,
        src,
        sourceObjectUrl: true,
        batchUpload: files.length > 1,
        w: dim.w, h: dim.h,
        manualSrc: null,
        cutout: null,
        bgProgress: { key:'queued', percent:0 },
        bgError: null,
      };
    }));

    setItems(prev => {
      const next = [...prev, ...prepared];
      // Auto-activate the first newly-added if nothing was active
      if (!activeId && prepared.length) queueMicrotask(() => setActiveId(prepared[0].id));
      return next;
    });

    // Seed the synchronous snapshot before queuing because React state effects
    // run after this handler returns.
    itemsRef.current = [...itemsRef.current, ...prepared];
    // Start the sequential background-removal queue automatically after the batch is in the synchronized ref.
    prepared.forEach(item => enqueueBgRemoval(item.id, item, files.length > 1));
  };

  const useSample = async () => {
    // Add the sample as a new photo
    const src = 'assets/product-upload.jpg';
    const dim = await dimensionsFromSrc(src);
    const id = `it_${Date.now()}_sample`;
    const item = {
      id, name: 'sample-pad.jpg', src,
      w: dim.w, h: dim.h,
      manualSrc: null,
      cutout: null,
      bgProgress: { key:'not-started', percent:0 },
      bgError: null,
    };
    itemsRef.current = [...itemsRef.current, item];
    setItems(prev => [...prev, item]);
    if (!activeId) setActiveId(id);
    enqueueBgRemoval(id, item);
  };

  const onDrop = (e) => {
    e.preventDefault(); setDragOver(false);
    if (e.dataTransfer.files) ingestFiles(e.dataTransfer.files);
  };

  const removeItem = (id) => {
    const removed = itemsRef.current.find(item => item.id === id);
    if (removed?.cutout?.startsWith?.('blob:')) URL.revokeObjectURL(removed.cutout);
    if (removed?.sourceObjectUrl && removed.src?.startsWith?.('blob:')) URL.revokeObjectURL(removed.src);
    setItems(prev => prev.filter(it => it.id !== id));
    setSelection(prev => { const n = new Set(prev); n.delete(id); return n; });
    if (activeId === id) {
      setItems(prev => {
        const still = prev.filter(it => it.id !== id);
        setActiveId(still.length ? still[0].id : null);
        return still;
      });
    }
  };

  const startBgRemoval = (id) => {
    const item = itemsRef.current.find(it => it.id === id) || items.find(it => it.id === id);
    if (!item || item.cutout || item.bgProgress?.key === 'processing' || item.bgProgress?.key === 'queued') return;
    patchItem(id, { cutout: null, bgError: null, bgProgress:{ key:'queued', percent:0 } });
    enqueueBgRemoval(id, item);
  };

  const retryBgRemoval = (id) => startBgRemoval(id);

  const runBgRemovalBatch = () => {
    const targetIds = selection.size > 0 ? Array.from(selection) : items.map(it => it.id);
    targetIds.forEach((id) => {
      const item = itemsRef.current.find(it => it.id === id) || items.find(it => it.id === id);
      if (!item || item.cutout || ['queued','processing'].includes(item.bgProgress?.key)) return;
      startBgRemoval(id);
    });
  };

  const toggleSelection = (id) => {
    setSelection(prev => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
  };
  const selectAll   = () => setSelection(new Set(items.map(it => it.id)));
  const selectNone  = () => setSelection(new Set());

  const bulkRemoveSelected = () => {
    if (selection.size === 0) return;
    const toRemove = new Set(selection);
    itemsRef.current.filter(item => toRemove.has(item.id)).forEach(item => {
      if (item.cutout?.startsWith?.('blob:')) URL.revokeObjectURL(item.cutout);
      if (item.sourceObjectUrl && item.src?.startsWith?.('blob:')) URL.revokeObjectURL(item.src);
    });
    setItems(prev => prev.filter(it => !toRemove.has(it.id)));
    setSelection(new Set());
    if (activeId && toRemove.has(activeId)) {
      setItems(prev => { setActiveId(prev.length ? prev[0].id : null); return prev; });
    }
  };

  const downloadOne = (src, filename) => {
    const a = document.createElement('a');
    a.href = src; a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
  };

  const makeZipBlob = (files) => {
    const encoder = new TextEncoder();
    const crcTable = makeZipBlob.crcTable || (makeZipBlob.crcTable = Array.from({ length:256 }, (_, value) => {
      let crc = value;
      for (let bit = 0; bit < 8; bit += 1) crc = (crc & 1) ? (0xEDB88320 ^ (crc >>> 1)) : (crc >>> 1);
      return crc >>> 0;
    }));
    const crc32 = (bytes) => {
      let crc = 0xFFFFFFFF;
      for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xFF] ^ (crc >>> 8);
      return (crc ^ 0xFFFFFFFF) >>> 0;
    };
    const localParts = [];
    const centralParts = [];
    let offset = 0;
    for (const file of files) {
      const name = encoder.encode(file.name);
      const bytes = file.bytes;
      const crc = crc32(bytes);
      const local = new Uint8Array(30 + name.length);
      const lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034B50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x0800, true);
      lv.setUint16(8, 0, true); lv.setUint32(14, crc, true); lv.setUint32(18, bytes.length, true); lv.setUint32(22, bytes.length, true); lv.setUint16(26, name.length, true);
      local.set(name, 30);
      localParts.push(local, bytes);

      const central = new Uint8Array(46 + name.length);
      const cv = new DataView(central.buffer);
      cv.setUint32(0, 0x02014B50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true); cv.setUint32(16, crc, true); cv.setUint32(20, bytes.length, true); cv.setUint32(24, bytes.length, true); cv.setUint16(28, name.length, true); cv.setUint32(42, offset, true);
      central.set(name, 46);
      centralParts.push(central);
      offset += local.length + bytes.length;
    }
    const centralSize = centralParts.reduce((total, part) => total + part.length, 0);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054B50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true); ev.setUint32(12, centralSize, true); ev.setUint32(16, offset, true);
    return new Blob([...localParts, ...centralParts, end], { type:'application/zip' });
  };

  const saveDataUrlToPhone = async (src, filename) => {
    if (!src || !filename) return;
    try {
      const response = await fetch(src);
      const blob = await response.blob();
      const file = new File([blob], filename, { type: blob.type || 'image/png' });
      if (navigator.share && navigator.canShare && navigator.canShare({ files:[file] })) {
        await navigator.share({ files:[file], title:'Wonder Pads Studio', text:'Saved from Wonder Pads Studio' });
        return 'shared';
      }
      const objectUrl = URL.createObjectURL(blob);
      downloadOne(objectUrl, filename);
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
      return 'downloaded';
    } catch (error) {
      try { window.open(src, '_blank', 'noopener,noreferrer'); return 'opened'; }
      catch (_) { return 'failed'; }
    }
  };

  // ===== Saving transparent PNGs =====
  const baseNameOf = (item) => String(item.name || 'photo').replace(/\.[^.]+$/, '').replace(/[^\w\-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'photo';
  const cutoutFilename = (item) => `${baseNameOf(item)}-cutout.png`;

  // The cutout is already a see-through PNG. This makes sure what gets saved really is a PNG.
  const cutoutPngBlob = async (item) => {
    const blob = await (await fetch(item.cutout)).blob();
    if (blob.type === 'image/png') return blob;
    const bmp = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = bmp.width; canvas.height = bmp.height;
    canvas.getContext('2d').drawImage(bmp, 0, 0);
    if (bmp.close) bmp.close();
    const png = await new Promise(res => canvas.toBlob(res, 'image/png'));
    if (!png) throw new Error('This browser could not create the PNG.');
    return png;
  };

  const flashNotice = (text) => {
    setNotice(text);
    window.setTimeout(() => setNotice(current => (current === text ? '' : current)), 7000);
  };

  const saveCutout = async (item) => {
    if (!item || !item.cutout) return;
    try {
      const blob = await cutoutPngBlob(item);
      const url = URL.createObjectURL(blob);
      const status = await saveDataUrlToPhone(url, cutoutFilename(item));
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      flashNotice(status === 'shared' ? 'Choose Save Image in the share sheet' : status === 'downloaded' ? 'Saved to Downloads' : status === 'opened' ? 'Image opened — hold it and choose Save to Photos' : 'Could not save automatically');
    } catch (e) {
      flashNotice(e.message || 'Could not save this image');
    }
  };

  // Every ready cutout (or only the selected ones) in one ZIP of transparent PNGs.
  const saveAllCutouts = async () => {
    const pool = selection.size > 0 ? items.filter(it => selection.has(it.id)) : items;
    const ready = pool.filter(it => it.cutout);
    if (!ready.length || savingAll) return;
    setSavingAll(true);
    try {
      const used = new Set();
      const files = [];
      for (let i = 0; i < ready.length; i += 1) {
        flashNotice(`Preparing ${i + 1} of ${ready.length}…`);
        const blob = await cutoutPngBlob(ready[i]);
        let name = cutoutFilename(ready[i]);
        if (used.has(name)) name = `${String(i + 1).padStart(2, '0')}-${name}`;
        used.add(name);
        files.push({ name, bytes: new Uint8Array(await blob.arrayBuffer()) });
        await new Promise(resolve => setTimeout(resolve, 40));
      }
      if (files.length === 1) {
        const url = URL.createObjectURL(new Blob([files[0].bytes], { type: 'image/png' }));
        downloadOne(url, files[0].name);
        window.setTimeout(() => URL.revokeObjectURL(url), 60000);
        flashNotice('Saved 1 transparent PNG');
      } else {
        const zip = makeZipBlob(files);
        const url = URL.createObjectURL(zip);
        downloadOne(url, `wonder-pads-cutouts-${new Date().toISOString().slice(0, 10)}.zip`);
        window.setTimeout(() => URL.revokeObjectURL(url), 60000);
        flashNotice(`${files.length} transparent PNGs saved in one ZIP`);
      }
    } catch (e) {
      flashNotice(e.message || 'Could not save the cutouts');
    } finally {
      setSavingAll(false);
    }
  };

  const openEditor = (item) => {
    if (!item || !item.cutout) return;
    setActiveId(item.id);
    setMenuOpenId(null);
    setShowEditor(true);
  };

  // ---- Auto-save: the workspace is kept in browser storage so a refresh or tab switch doesn't lose uploads ----
  const [draftOffer, setDraftOffer] = useState(null);   // {count, savedAt} when an earlier session can be resumed
  const draftOfferRef = useRef(null);
  const draftBusy = useRef(false);
  const blobCache = useRef(new Map());
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const rec = window.WPDrafts && await window.WPDrafts.get('workspace');
        if (alive && rec && rec.items && rec.items.length) { draftOfferRef.current = { count: rec.items.length, savedAt: rec.savedAt }; setDraftOffer(draftOfferRef.current); }
      } catch (_) {}
    })();
    return () => { alive = false; };
  }, []);
  const draftBlob = async (url) => {
    if (!url) return null;
    const hit = blobCache.current.get(url);
    if (hit) return hit;
    const b = await window.WPDrafts.toBlob(url);
    blobCache.current.set(url, b);
    return b;
  };
  useEffect(() => {
    if (!window.WPDrafts || draftOfferRef.current) return;
    const timer = window.setTimeout(async () => {
      if (draftBusy.current) return;
      draftBusy.current = true;
      try {
        if (!items.length) { await window.WPDrafts.del('workspace'); return; }
        const out = [];
        for (const it of items) {
          if (!it.src) continue;
          out.push({
            id: it.id, name: it.name, w: it.w, h: it.h,
            batchUpload: !!it.batchUpload, cutoutEdited: !!it.cutoutEdited, cutoutMethod: it.cutoutMethod || '',
            original: await draftBlob(it.src), manualSrc: await draftBlob(it.manualSrc), cutout: await draftBlob(it.cutout),
          });
        }
        await window.WPDrafts.put({ id: 'workspace', savedAt: Date.now(), activeId, items: out });
      } catch (e) {
        try { window.dispatchEvent(new CustomEvent('wp-storage-warning', { detail: 'Your BG Remove workspace could not be auto-saved (' + (e.message || 'storage is full') + '). Save your cutouts before leaving.' })); } catch (_) {}
      } finally { draftBusy.current = false; }
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [items, activeId, draftOffer]);
  const resumeDraft = async () => {
    try {
      const rec = await window.WPDrafts.get('workspace');
      const url = (b) => (b ? URL.createObjectURL(b) : null);
      const restoredItems = (rec?.items || []).filter(r => !itemsRef.current.some(it => it.id === r.id)).map(r => {
        const src = url(r.original);
        const cutout = url(r.cutout);
        return {
          id: r.id, name: r.name, src, sourceObjectUrl: true, batchUpload: !!r.batchUpload, w: r.w, h: r.h,
          manualSrc: url(r.manualSrc), cutout, cutoutEdited: !!r.cutoutEdited, cutoutMethod: r.cutoutMethod || (cutout ? 'restored' : ''),
          bgProgress: cutout ? { key:'done', percent:100 } : { key:'queued', percent:0 }, bgError: null, restored: true,
        };
      });
      draftOfferRef.current = null;
      itemsRef.current = [...itemsRef.current, ...restoredItems];
      setItems(prev => [...prev, ...restoredItems]);
      setDraftOffer(null);
      if (rec?.activeId && restoredItems.some(i => i.id === rec.activeId)) setActiveId(rec.activeId); else if (restoredItems[0] && !activeId) setActiveId(restoredItems[0].id);
      restoredItems.filter(i => !i.cutout).forEach(i => enqueueBgRemoval(i.id, i, restoredItems.length > 1));
    } catch (e) { setDraftOffer(null); draftOfferRef.current = null; }
  };
  const discardDraft = async () => {
    draftOfferRef.current = null; setDraftOffer(null);
    try { await window.WPDrafts.del('workspace'); } catch (_) {}
  };

  // Hands the background-removed (transparent) photos over to the Resize screen, where they can
  // be fitted into a quarter circle, a custom size, etc. The Resize screen picks them up on open.
  const sendToResize = async (list) => {
    const ready = (list || []).filter(item => item.cutout);
    if (!ready.length || sendingToResize) return;
    setSendingToResize(true);
    try {
      const files = [];
      for (const item of ready) {
        const blob = await (await fetch(item.cutout)).blob();
        const base = String(item.name || 'photo').replace(/\.[^.]+$/, '').replace(/[^\w\-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'photo';
        files.push(new File([blob], `${base}-cutout.png`, { type: blob.type || 'image/png' }));
      }
      window.__wpResizeInbox = [...(window.__wpResizeInbox || []), ...files];
      if (onGoto) onGoto('resize');
    } catch (error) {
      console.warn('Could not send to Resize', error);
      flashNotice('Could not send the photos to Resize. Please try again.');
    } finally {
      setSendingToResize(false);
    }
  };

  // Counts for the header (and for the Overview screen)
  const stats = useMemo(() => {
    const total = items.length;
    const cutoutsDone = items.filter(it => !!it.cutout).length;
    const processing = items.filter(it => ['queued','processing'].includes(it.bgProgress?.key)).length;
    const notStarted = items.filter(it => !it.cutout && !it.bgError && !['queued','processing'].includes(it.bgProgress?.key)).length;
    const errored = items.filter(it => !!it.bgError).length;
    return { total, cutoutsDone, processing, notStarted, errored, withResults: 0 };
  }, [items]);
  useEffect(() => {
    try { localStorage.setItem('wp_production_summary', JSON.stringify(stats)); } catch (_) {}
    window.dispatchEvent(new CustomEvent('wp-overview-updated'));
  }, [stats]);

  const selectedReady = items.filter(item => selection.has(item.id) && item.cutout).length;
  const allReady = items.filter(item => item.cutout).length;

  return (
      <div className="page">
      {showEditor && activeItem?.src && (
        <CutoutEditor
          original={activeItem.src}
          cutout={activeItem.cutout || activeItem.manualSrc || activeItem.src}
          onSave={(newSrc)=>{
            patchItem(activeItem.id, activeItem.cutout ? { cutout:newSrc, cutoutEdited:true } : { manualSrc:newSrc });
            setShowEditor(false);
          }}
          onClose={()=>setShowEditor(false)}
        />
      )}

      {draftOffer && <div className="wp-resume-bar"><div><strong>Resume your last session?</strong> <span>{draftOffer.count} photo{draftOffer.count===1?'':'s'} from your previous BG Remove workspace {draftOffer.savedAt ? '(' + new Date(draftOffer.savedAt).toLocaleString([], {month:'short', day:'numeric', hour:'numeric', minute:'2-digit'}) + ')' : ''} {draftOffer.count===1?'was':'were'} kept on this device.</span></div><div className="row" style={{gap:8}}><button type="button" className="btn btn-primary" onClick={resumeDraft}>Resume session</button><button type="button" className="btn btn-ghost" onClick={discardDraft}>Discard</button></div></div>}

      <div className="page-head">
        <div>
          <div className="row" style={{gap:10, marginBottom:8}}>
            <span className="pill pill-sage"><span className="pill-dot"/> BG Remove</span>
            <span className="pill pill-blush">Bulk upload · in-browser</span>
          </div>
          <div className="page-title">Remove backgrounds in bulk<span style={{color:'var(--rose)', fontStyle:'italic'}}>.</span></div>
          <div className="page-sub">Drop up to 50 product photos at once. Background removal starts automatically after upload. When a cutout is ready, tap <b>Save image</b> for a transparent PNG, or <b>Edit cutout</b> to clean up fine lines.</div>
        </div>
      </div>

      {/* ==== PHOTOS ==== */}
      <div className="production-gallery-shell" style={{marginBottom:24}}>
        <div className="row between production-gallery-head" style={{marginBottom:14}}>
          <div className="row" style={{gap:10}}>
            <div className="serif" style={{fontSize:22}}>Photos</div>
            {items.length > 0 && (
              <>
                <span className="pill pill-linen">{stats.total}</span>
                {stats.processing > 0 && <span className="pill pill-blush"><span className="spinner" style={{width:10, height:10, borderWidth:1.5, marginRight:4}}/> {stats.processing} removing</span>}
                {stats.notStarted > 0 && <span className="pill pill-linen">{stats.notStarted} awaiting BG Remove</span>}
                {stats.cutoutsDone > 0 && <span className="pill pill-sage"><Icon name="check" className="ico-sm"/> {stats.cutoutsDone} ready</span>}
                {stats.errored > 0 && <span className="pill pill-draft">{stats.errored} failed</span>}
              </>
            )}
          </div>
          <div className="row production-gallery-actions" style={{gap:8}}>
            {items.length > 0 && (
              <>
                {selection.size > 0 ? (
                  <>
                    <span style={{fontSize:12.5, color:'var(--muted)', marginRight:4}}>{selection.size} selected</span>
                    <button className="btn btn-ghost" style={{padding:'7px 12px', fontSize:12}} onClick={selectNone}>Clear</button>
                    <button className="btn btn-ghost" style={{padding:'7px 12px', fontSize:12, color:'#B84A5F'}} onClick={bulkRemoveSelected}>
                      <Icon name="trash" className="ico-sm"/> Remove
                    </button>
                    <button className="btn btn-blush" style={{padding:'7px 12px', fontSize:12}} disabled={!items.some(item => selection.has(item.id) && !item.cutout && !['queued','processing'].includes(item.bgProgress?.key))} onClick={runBgRemovalBatch}>
                      <Icon name="scissors" className="ico-sm"/> Remove BG · {items.filter(item => selection.has(item.id) && !item.cutout && !['queued','processing'].includes(item.bgProgress?.key)).length}
                    </button>
                    <button className="btn btn-primary" style={{padding:'7px 12px', fontSize:12}} disabled={savingAll || !selectedReady} onClick={saveAllCutouts} title="Save the selected cutouts as transparent PNGs in one ZIP">
                      <Icon name={savingAll ? 'refresh' : 'download'} className="ico-sm"/> {savingAll ? 'Preparing…' : `Save images · ${selectedReady}`}
                    </button>
                    <button className="btn btn-blush" style={{padding:'7px 12px', fontSize:12}} disabled={sendingToResize || !selectedReady} onClick={()=>sendToResize(items.filter(item => selection.has(item.id)))} title="Send the background-removed photos to the Resize screen (quarter circles, custom sizes…)">
                      <Icon name="layout" className="ico-sm"/> {sendingToResize ? 'Sending…' : `Send to Resize · ${selectedReady}`}
                    </button>
                  </>
                ) : (
                  <>
                    <button className="btn btn-ghost" style={{padding:'7px 12px', fontSize:12}} onClick={selectAll}>Select all</button>
                    <button className="btn btn-ghost" style={{padding:'7px 12px', fontSize:12}} onClick={()=> fileInputRef.current && fileInputRef.current.click()}>
                      <Icon name="plus" className="ico-sm"/> Add more
                    </button>
                    <button className="btn btn-primary" style={{padding:'7px 12px', fontSize:12}} disabled={savingAll || !allReady} onClick={saveAllCutouts} title="Save every ready cutout as a transparent PNG in one ZIP">
                      <Icon name={savingAll ? 'refresh' : 'download'} className="ico-sm"/> {savingAll ? 'Preparing…' : `Save all images · ${allReady}`}
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        </div>

        {notice && <div role="status" style={{margin:'0 0 12px', padding:'10px 14px', borderRadius:12, background:'var(--blush-soft)', border:'1px solid rgba(196,122,184,.3)', fontSize:12.5}}>{notice}</div>}

        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          multiple
          style={{display:'none'}}
          onChange={(e)=> { ingestFiles(e.target.files); e.target.value = ''; }}
        />

        {items.length === 0 && (
          <div
            className="upload-zone"
            style={dragOver ? {background:'linear-gradient(160deg,#FDF5FA,#F7DFEE)', borderColor:'var(--blush-deep)', transform:'scale(1.005)'} : {}}
            onClick={()=> fileInputRef.current && fileInputRef.current.click()}
            onDragOver={(e)=>{ e.preventDefault(); setDragOver(true); }}
            onDragLeave={()=> setDragOver(false)}
            onDrop={onDrop}
          >
            <div style={{width:56, height:56, borderRadius:14, background:'#fff', margin:'0 auto 12px', display:'flex', alignItems:'center', justifyContent:'center', color:'var(--rose)', boxShadow:'0 2px 10px rgba(196,122,184,.2)'}}>
              <Icon name="upload" className="ico-lg"/>
            </div>
            <div className="serif" style={{fontSize:20, color:'var(--ink)'}}>Drop product photos here</div>
            <div style={{fontSize:12.5, color:'var(--muted)', marginTop:6}}>PNG, JPG or WEBP · up to 50 files · any background works · mobile-safe processing</div>
            <div className="row" style={{marginTop:14, justifyContent:'center', gap:8}}>
              <button className="btn btn-blush" onClick={(e)=>{ e.stopPropagation(); fileInputRef.current && fileInputRef.current.click(); }}>
                <Icon name="photo" className="ico-sm"/> Browse files
              </button>
              <button className="btn btn-ghost" onClick={(e)=>{ e.stopPropagation(); useSample(); }}>
                <Icon name="sparkle2" className="ico-sm"/> Try a sample
              </button>
            </div>
          </div>
        )}

        {items.length > 0 && (
          <div
            onDragOver={(e)=>{ e.preventDefault(); setDragOver(true); }}
            onDragLeave={()=> setDragOver(false)}
            onDrop={onDrop}
            style={{border: dragOver ? '2px dashed var(--blush-deep)' : '2px dashed transparent', borderRadius:14, padding: dragOver ? 8 : 0, transition:'.15s'}}
          >
            <div style={{display:'grid', gridTemplateColumns:'repeat(auto-fill, minmax(150px, 1fr))', gap:12}}>
              {items.map(it => {
                const isActive = it.id === activeId;
                const isSelected = selection.has(it.id);
                const done = !!it.cutout;
                const menuOpen = menuOpenId === it.id;
                return (
                  <div key={it.id}
                       onClick={()=>{ setActiveId(it.id); if (done) openEditor(it); }}
                       style={{
                         position:'relative',
                         borderRadius:14,
                         overflow:'hidden',
                         background:'#fff',
                         border: isActive ? '2px solid var(--blush-deep)' : (isSelected ? '2px solid var(--sage-deep)' : '1px solid var(--line)'),
                         cursor: done ? 'pointer' : 'default',
                         transition:'.15s',
                         boxShadow: isActive ? '0 8px 24px rgba(196,122,184,.2)' : 'var(--shadow-sm)',
                       }}>
                    {/* Thumbnail — checkerboard shows the see-through areas of the cutout */}
                    <div style={{position:'relative', aspectRatio:'1/1', background:'conic-gradient(#F1EDE8 25%, #fff 0 50%, #F1EDE8 0 75%, #fff 0) 0 0/16px 16px'}}>
                      <img src={it.cutout || it.manualSrc || it.src} alt={it.name} loading="lazy" decoding="async"
                        style={{width:'100%', height:'100%', objectFit:'contain'}}/>

                      {/* Status ribbon */}
                      <div style={{position:'absolute', top:8, left:8, right:8, display:'flex', justifyContent:'space-between', gap:6, pointerEvents:'none'}}>
                        <div style={{pointerEvents:'auto'}}>
                          {done && <span className="pill pill-sage"><Icon name="check" className="ico-sm"/> Cutout</span>}
                          {!done && !it.bgError && <span className="pill pill-blush"><span className="spinner" style={{width:10, height:10, borderWidth:1.5, marginRight:4}}/> {it.bgProgress?.percent || 0}%</span>}
                          {it.bgError && <span className="pill pill-draft" title={it.bgError}>Failed</span>}
                        </div>
                        <div style={{display:'flex', gap:4}}>
                          <button
                            onClick={(e)=>{ e.stopPropagation(); toggleSelection(it.id); }}
                            title={isSelected ? 'Unselect' : 'Select'}
                            style={{
                              width:24, height:24, borderRadius:'50%',
                              background: isSelected ? 'var(--sage-deep)' : 'rgba(255,255,255,.9)',
                              color: isSelected ? '#fff' : 'var(--ink-soft)',
                              border: isSelected ? 'none' : '1px solid rgba(0,0,0,.08)',
                              display:'flex', alignItems:'center', justifyContent:'center', cursor:'pointer',
                              boxShadow:'0 1px 3px rgba(0,0,0,.1)'
                            }}>
                            {isSelected ? <Icon name="check" className="ico-sm"/> : <span style={{width:10, height:10, borderRadius:'50%', border:'1.5px solid currentColor'}}/>}
                          </button>
                          <button
                            onClick={(e)=>{ e.stopPropagation(); removeItem(it.id); }}
                            title="Remove"
                            style={{width:24, height:24, borderRadius:'50%', background:'rgba(255,255,255,.9)', color:'#B84A5F', border:'1px solid rgba(0,0,0,.08)', display:'flex', alignItems:'center', justifyContent:'center', cursor:'pointer', boxShadow:'0 1px 3px rgba(0,0,0,.1)'}}>
                            <Icon name="x" className="ico-sm"/>
                          </button>
                        </div>
                      </div>

                      {/* Progress bar overlay while processing */}
                      {!done && !it.bgError && (
                        <div style={{position:'absolute', bottom:0, left:0, right:0, height:3, background:'rgba(0,0,0,.05)'}}>
                          <div style={{height:'100%', width:(it.bgProgress?.percent||0)+'%', background:'linear-gradient(90deg, var(--blush-deep), var(--rose))', transition:'width .3s'}}/>
                        </div>
                      )}

                      {/* Failure retry */}
                      {it.bgError && (
                        <div style={{position:'absolute', bottom:8, left:8, right:8}}>
                          <div title={it.bgError} style={{marginBottom:5, padding:'4px 7px', borderRadius:8, background:'rgba(255,255,255,.94)', color:'#8A4635', fontSize:9.5, lineHeight:1.25, overflow:'hidden', display:'-webkit-box', WebkitLineClamp:2, WebkitBoxOrient:'vertical'}}>
                            {it.bgError}
                          </div>
                          <button className="btn btn-blush" style={{width:'100%', justifyContent:'center', padding:'5px 8px', fontSize:11}}
                            onClick={(e)=>{ e.stopPropagation(); retryBgRemoval(it.id); }}>
                            <Icon name="refresh" className="ico-sm"/> Retry
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Meta row */}
                    <div style={{padding:'8px 10px 10px'}}>
                      <div style={{fontSize:12, fontWeight:600, color:'var(--ink)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis'}}>{it.name}</div>
                      <div style={{fontSize:10.5, color:'var(--muted)', marginTop:2, display:'flex', justifyContent:'space-between'}}>
                        <span>{it.w}×{it.h}</span>
                        {it.cutoutEdited && <span>edited</span>}
                      </div>
                      <div className="cutout-actions" onClick={(e)=>e.stopPropagation()}>
                        <button className="btn btn-primary cutout-save-btn" disabled={!done} title={done ? 'Save the transparent PNG' : 'Available when BG Remove finishes'} onClick={()=>saveCutout(it)}>
                          <Icon name="download" className="ico-sm"/> Save image
                        </button>
                        <div className="cutout-actions-row">
                          <button className="btn btn-ghost gallery-action-btn" disabled={!done} title={done ? 'Clean up the cutout edges' : 'Available when BG Remove finishes'} onClick={()=>openEditor(it)}>
                            <Icon name="edit" className="ico-sm"/> Edit cutout
                          </button>
                          <button className="btn btn-ghost cutout-more-btn" aria-label="More actions" aria-expanded={menuOpen} title="More" onClick={()=>setMenuOpenId(menuOpen ? null : it.id)}>⋯</button>
                        </div>
                        {menuOpen && (
                          <div className="cutout-menu">
                            <button type="button" className="btn btn-ghost" disabled={!done || sendingToResize} onClick={()=>{ setMenuOpenId(null); sendToResize([it]); }}><Icon name="layout" className="ico-sm"/> Send to Resize</button>
                            <button type="button" className="btn btn-ghost" style={{color:'#B84A5F'}} onClick={()=>{ setMenuOpenId(null); removeItem(it.id); }}><Icon name="trash" className="ico-sm"/> Remove</button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* + tile at end */}
              <button
                onClick={()=> fileInputRef.current && fileInputRef.current.click()}
                style={{
                  aspectRatio:'1/1',
                  borderRadius:14,
                  border:'1.5px dashed rgba(196,122,184,.35)',
                  background:'linear-gradient(160deg, #FEFAFC 0%, #FBEEF6 100%)',
                  display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center',
                  gap:8, color:'var(--rose)', cursor:'pointer',
                  transition:'.15s',
                }}>
                <div style={{width:40, height:40, borderRadius:12, background:'#fff', display:'flex', alignItems:'center', justifyContent:'center', boxShadow:'0 2px 8px rgba(196,122,184,.15)'}}>
                  <Icon name="plus" className="ico-lg"/>
                </div>
                <div style={{fontSize:12, fontWeight:600, color:'var(--ink-soft)'}}>Add more</div>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
window.ProductionGenerator = ProductionGenerator;
