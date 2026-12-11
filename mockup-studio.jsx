(() => {
  const { useEffect, useRef, useState } = React;
  const render = window.WPMockup;
  const store = window.WPMockupAssets;
  const minZoom = 0.25;
  const maxZoom = 6;
  const clampZoom = zoom => Math.max(minZoom, Math.min(maxZoom, zoom));
  const clampPosition = value => Math.max(-1, Math.min(1, value));
  const initialPlacement = { x: 0, y: 0, zoom: 1.2, angle: 0 };
  const imageTypes = ['image/jpeg', 'image/png', 'image/webp'];
  const labelFor = file => file.name.replace(/\.[^.]+$/, '');
  const slug = name => name.trim().replace(/[^a-z0-9_-]+/gi, '-').replace(/^-|-$/g, '') || 'pad';
  const placementTools = {
    zoom: { label: 'Zoom', short: 'Zoom', min: minZoom, max: maxZoom, step: 0.01 },
    x: { label: 'Horizontal position', short: 'Horizontal', min: -1, max: 1, step: 0.01 },
    y: { label: 'Vertical position', short: 'Vertical', min: -1, max: 1, step: 0.01 },
    angle: { label: 'Rotation', short: 'Rotate', min: -180, max: 180, step: 1 },
  };
  const allowedOutlineIds = ['moon_rise', 'staple', 'mega_pad', 'surged_curvy'];
  const labels = { moon_rise: 'Moon Rise', staple: 'Staple', mega_pad: 'Mega Pad', surged_curvy: 'Curvy' };

  async function saveAssetFile(file, kind) {
    const name = labelFor(file);
    if (kind === 'fabric') {
      if (!imageTypes.includes(file.type)) throw new Error('Use PNG, JPG or WebP fabric photos.');
      await store.save({ kind, name, blob: file });
    } else if (/\.svg$/i.test(file.name)) {
      await store.save({ kind: 'outline', name, outline: render.readSVG(await file.text()) });
    } else {
      if (file.type !== 'image/png') throw new Error('Use a transparent cutout PNG or a silhouette SVG.');
      await render.readCutout(file);
      await store.save({ kind, name, blob: file });
    }
  }

  async function importSiteLibrary(file, onProgress) {
    const data = JSON.parse(await file.text());
    if (data.format !== 'wonder-pads-photo-library' || data.version !== 1 ||
        !Array.isArray(data.cutouts) || !Array.isArray(data.fabrics)) {
      throw new Error('Choose a Wonder Pads Photo Studio library export.');
    }

    // Check the format before replacing any existing entries.
    const cutouts = data.cutouts.map(({ family, length, image }) => {
      if (!allowedOutlineIds.includes(family) || !Number.isFinite(length) || length < 6 || length > 20 ||
          typeof image !== 'string' || !image.startsWith('data:image/png;base64,')) {
        throw new Error('The library contains an unsupported cutout.');
      }
      return { id: `site-cutout:${family}:${length}`, kind: 'cutout', name: `${labels[family]} · ${length}″`, image };
    });
    const fabrics = data.fabrics.map(({ id, name, image }) => {
      if (typeof id !== 'string' || !id || typeof name !== 'string' || !name.trim() ||
          typeof image !== 'string' || !/^data:image\/(?:jpeg|png|webp);base64,/i.test(image)) {
        throw new Error('The library contains an unsupported fabric photo.');
      }
      return { id: `site-fabric:${id}`, kind: 'fabric', name: name.trim(), image };
    });

    let saved = 0;
    let failed = 0;
    for (const entry of [...cutouts, ...fabrics]) {
      const { image, ...asset } = entry;
      try {
        const blob = await (await fetch(image)).blob();
        if (asset.kind === 'cutout') await render.readCutout(blob);
        await store.save({ ...asset, blob });
        saved++;
      } catch (_) {
        failed++;
      }
      onProgress(saved + failed, cutouts.length + fabrics.length);
    }
    return { saved, failed };
  }

  function downloadPrepared(file) {
    if (navigator.canShare?.({ files: [file] }) && navigator.share) {
      return navigator.share({ files: [file] });
    }
    window.WPSilhouette.download(file, file.name);
  }

  function AssetLibrary({ kind, cards, selected, onSelect, onChange, onNotice }) {
    const [search, setSearch] = useState('');
    const [working, setWorking] = useState(false);
    const [confirmRemove, setConfirmRemove] = useState('');
    const isFabric = kind === 'fabric';
    const visible = cards.filter(card => (isFabric ? card.kind === 'fabric' : card.kind !== 'fabric') &&
      card.name.toLowerCase().includes(search.trim().toLowerCase()));

    async function importFiles(event) {
      const files = Array.from(event.target.files);
      event.target.value = '';
      if (!files.length) return;
      setWorking(true);
      let added = 0;
      const failures = [];
      try {
        for (const file of files) {
          try {
            await saveAssetFile(file, kind);
            added++;
          } catch (error) {
            failures.push(`${file.name} — ${error.message || 'Could not save this file.'}`);
          }
        }
        await onChange();
        onNotice(`${added} ${isFabric ? 'fabric photos' : 'cutouts or outlines'} added.${failures.length ? ' ' + failures.join(' ') : ''}`, !!failures.length);
      } catch (error) {
        onNotice(error.message, true);
      } finally {
        setWorking(false);
      }
    }

    async function remove(card) {
      if (confirmRemove !== card.id) {
        setConfirmRemove(card.id);
        return;
      }
      try {
        await store.remove(card.id);
        await onChange();
        if (card.id === selected) onSelect('');
        onNotice(`Removed ${card.name}.`);
      } catch (error) {
        onNotice(error.message || 'Could not remove this item.', true);
      } finally {
        setConfirmRemove('');
      }
    }

    return <div className="wp-mock-library">
      <div className="wp-mock-gallery-tools">
        <input type="search" aria-label={isFabric ? 'Search fabrics' : 'Search cutouts'}
          placeholder={isFabric ? 'Search fabrics' : 'Search cutouts'} value={search} onChange={e => setSearch(e.target.value)} />
        <label className="wp-sil-upload">{working ? 'Importing…' : isFabric ? 'Import photos' : 'Import PNG/SVG'}
          <input type="file" multiple accept={isFabric ? imageTypes.join(',') : 'image/png,image/svg+xml,.svg'}
            disabled={working} onChange={importFiles} aria-label={isFabric ? 'Import fabric photos' : 'Import PNG or SVG'} />
        </label>
      </div>
      {visible.length ? <ul className="wp-mock-cards">{visible.map(card => <li key={card.id}>
        <button type="button" className="wp-mock-card" aria-pressed={selected === card.id} onClick={() => onSelect(card.id)}>
          {card.thumb && <img src={card.thumb} alt="" loading="lazy" />}
          <span>{card.name}</span>
        </button>
        <button type="button" className="wp-mock-remove" aria-label={`${confirmRemove === card.id ? 'Confirm removal of' : 'Remove'} ${card.name}`} onClick={() => remove(card)}>
          {confirmRemove === card.id ? 'Confirm remove' : 'Remove'}
        </button>
      </li>)}</ul> : <p>{search.trim() ? 'No matches.' : isFabric ? 'No fabrics saved yet.' : 'No cutouts or outlines saved yet.'}</p>}
    </div>;
  }

  function MockupStudio({ currentOutline, currentName, active }) {
    const [cards, setCards] = useState([]);
    const [tab, setTab] = useState('cutout');
    const [panel, setPanel] = useState('');
    const [placementTool, setPlacementTool] = useState('zoom');
    const [fabricSource, setFabricSource] = useState('wonder-pads');
    const toolsId = React.useId();
    const [cutoutId, setCutoutId] = useState(currentOutline ? 'current' : '');
    const [fabricId, setFabricId] = useState('');
    const [opening, setOpening] = useState(null);
    const [fabric, setFabric] = useState(null);
    const [showFullPhoto, setShowFullPhoto] = useState(false);
    const [color, setColor] = useState('#ffffff');
    const [placement, setPlacement] = useState(initialPlacement);
    const [name, setName] = useState(currentName || '');
    const [exports, setExports] = useState(null);
    const [notice, setNotice] = useState(null);
    const [busy, setBusy] = useState('');
    const [loading, setLoading] = useState(false);
    const [loadingFabric, setLoadingFabric] = useState(false);
    const preview = useRef(null);
    const pointers = useRef(new Map());
    const gesture = useRef(null);
    const placementRef = useRef(placement);
    placementRef.current = placement;
    const tell = (message, error = false) => setNotice({ message, error });
    const reload = async () => setCards(await store.list());

    useEffect(() => {
      if (!active) return;
      reload().catch(() => tell('Saved Gallery could not open on this device.', true));
      if (currentOutline) setCutoutId(id => id || 'current');
    }, [active, currentOutline]);
    useEffect(() => {
      let active = true;
      setOpening(null);
      setLoading(!!cutoutId);
      async function selectCutout() {
        const asset = cutoutId === 'current' ? { outline: currentOutline, name: currentName } : await store.get(cutoutId);
        if (!asset) throw new Error('This cutout is no longer available.');
        const { mask, outsideColor } = asset.outline
          ? { mask: render.makeOpening(asset.outline) }
          : await render.readCutout(asset.blob);
        if (active) {
          setOpening(mask);
          if (outsideColor) setColor(outsideColor);
          setName(asset.name || 'Pad');
        }
      }
      if (cutoutId) selectCutout().catch(error => { if (active) tell(error.message, true); })
        .finally(() => { if (active) setLoading(false); });
      return () => { active = false; };
    }, [cutoutId, currentOutline, currentName]);

    useEffect(() => {
      let active = true;
      setFabric(null);
      setLoadingFabric(!!fabricId);
      if (fabricId) store.get(fabricId).then(asset => {
        if (!asset) throw new Error('This fabric is no longer available.');
        return render.loadImage(asset.blob);
      }).then(image => { if (active) setFabric(image); })
        .catch(error => { if (active) tell(error.message || 'Could not open the fabric.', true); })
        .finally(() => { if (active) setLoadingFabric(false); });
      return () => { active = false; };
    }, [fabricId]);

    useEffect(() => {
      if (showFullPhoto && fabric) {
        const canvas = preview.current;
        const scale = Math.min(1, 700 / Math.max(fabric.naturalWidth, fabric.naturalHeight));
        canvas.width = Math.max(1, Math.round(fabric.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(fabric.naturalHeight * scale));
        canvas.getContext('2d').drawImage(fabric, 0, 0, canvas.width, canvas.height);
      } else if (opening) {
        render.draw(preview.current, { opening, color, fabric, placement, limit: 700 });
      }
    }, [opening, color, fabric, placement, showFullPhoto]);

    useEffect(() => {
      let active = true;
      setExports(null);
      if (!opening) return;
      const timer = setTimeout(async () => {
        const output = render.canvas(1, 1);
        try {
          render.draw(output, { opening, color });
          const cutout = await render.asPng(output);
          let mockup = null;
          if (fabric) {
            render.draw(output, { opening, color, fabric, placement });
            mockup = await render.asPng(output);
          }
          if (active) setExports({ opening, color, fabric, placement, cutout, mockup });
        } catch (error) {
          if (active) tell(error.message || 'Could not prepare the PNG.', true);
        }
      }, 140);
      return () => { active = false; clearTimeout(timer); };
    }, [opening, color, fabric, placement]);

    const prepared = exports?.opening === opening && exports.color === color &&
      exports.fabric === fabric && exports.placement === placement ? exports : null;
    const selectCutout = id => { setNotice(null); setCutoutId(id); };
    const selectFabric = id => {
      setNotice(null);
      if (id) setPanel('fabric');
      setShowFullPhoto(false);
      if (!id) setPanel(current => current === 'fabric' ? '' : current);
      setFabricId(id);
    };
    async function importCatalogueFabric(fabric, blob) {
      if (!imageTypes.includes(blob.type) && !['image/avif', 'image/gif'].includes(blob.type)) {
        throw new Error('The catalogue did not return a fabric photo.');
      }
      const id = 'site-live:' + fabric.id;
      await store.save({ id, kind: 'fabric', name: fabric.name, blob });
      await reload();
      if (id === fabricId) setFabric(await render.loadImage(blob));
      selectFabric(id);
      tell(`${fabric.name} saved to Fabrics.`);
    }

    const move = (key, value) => setPlacement(prev => ({ ...prev, [key]: Number(value) }));

    async function saveGallery() {
      if (!prepared) return;
      setBusy('Saving cutout…');
      try {
        const id = await store.save({ kind: 'cutout', name: name.trim() || 'Pad', blob: prepared.cutout });
        await reload();
        setCutoutId(id);
        tell('Cutout saved to Saved Gallery on this device.');
      } catch (error) {
        tell(error.message || 'Could not save the cutout.', true);
      } finally {
        setBusy('');
      }
    }

    async function saveFile(blob, suffix) {
      if (!blob) return;
      const file = new File([blob], `${slug(name)}-${suffix}.png`, { type: 'image/png' });
      try {
        await downloadPrepared(file);
      } catch (error) {
        if (error.name !== 'AbortError') tell('Could not share this PNG.', true);
      }
    }

    async function importSite(event) {
      const file = event.target.files[0];
      event.target.value = '';
      if (!file) return;
      setBusy('Importing Wonder Pads library…');
      try {
        const { saved, failed } = await importSiteLibrary(file,
          (done, total) => setBusy(`Importing Wonder Pads library… ${done} / ${total}`));
        await reload();
        tell(`${saved} items imported.${failed ? ` ${failed} could not be imported.` : ''}`, !!failed);
      } catch (error) {
        tell(error.message || 'Could not import the library.', true);
      } finally {
        setBusy('');
      }
    }

    function pointerPosition(rect) {
      const [first, second = first] = pointers.current.values();
      return {
        x: ((first.x + second.x) / 2 - rect.left) / rect.width - 0.5,
        y: ((first.y + second.y) / 2 - rect.top) / rect.height - 0.5,
        distance: pointers.current.size === 2 ? Math.max(1, Math.hypot(second.x - first.x, second.y - first.y)) : 1,
      };
    }

    function startGesture(element) {
      if (!pointers.current.size) {
        gesture.current = null;
        return;
      }
      const rect = element.getBoundingClientRect();
      gesture.current = { rect, anchor: pointerPosition(rect), start: placementRef.current };
    }

    function startDrag(event) {
      if (!fabric || showFullPhoto || event.button !== 0 || pointers.current.size >= 2) return;
      const element = event.currentTarget;
      element.setPointerCapture(event.pointerId);
      pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      startGesture(element);
    }

    function moveDrag(event) {
      const active = gesture.current;
      if (!active || !pointers.current.has(event.pointerId)) return;
      pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const { start, anchor, rect } = active;
      const point = pointerPosition(rect);
      const zoom = clampZoom(start.zoom * point.distance / anchor.distance);
      const ratio = zoom / start.zoom;
      const next = { ...start, zoom,
        x: clampPosition(point.x - (anchor.x - start.x) * ratio),
        y: clampPosition(point.y - (anchor.y - start.y) * ratio) };
      placementRef.current = next;
      setPlacement(next);
    }

    function finishDrag(event) {
      if (pointers.current.delete(event.pointerId)) startGesture(event.currentTarget);
    }

    function setZoom(value) {
      setShowFullPhoto(false);
      move('zoom', clampZoom(value));
    }

    const viewingPhoto = showFullPhoto && !!fabric;
    const adjusting = !!fabric && !!opening && !viewingPhoto;
    const { label, min, max, step } = placementTools[placementTool];
    const placementValue = placement[placementTool];
    const percent = (placementValue - min) / (max - min) * 100;
    const valueLabel = placementTool === 'angle' ? `${Math.round(placementValue)}°` : `${Math.round(placementValue * 100)}%`;
    const togglePanel = key => {
      if (key !== 'export') setShowFullPhoto(false);
      setPanel(current => current === key ? '' : key);
    };
    return <section className="wp-mock" aria-label="Cutout workspace" aria-busy={!!busy}>
      <div className="wp-mock-stage">
        <div className={`wp-mock-preview${fabric ? ' has-fabric' : ''}`}>
          {opening || viewingPhoto ? <canvas ref={preview} role="img"
            aria-label={viewingPhoto ? 'Full fabric photo' : fabric ? 'Fabric mockup preview' : 'Transparent cutout preview'}
            className={adjusting ? 'wp-mock-draggable' : ''} onPointerDown={startDrag} onPointerMove={moveDrag}
            onPointerUp={finishDrag} onPointerCancel={finishDrag} onLostPointerCapture={finishDrag} />
            : <p>{loading ? 'Opening cutout…' : 'Choose a cutout or a silhouette outline.'}</p>}
        </div>
        {(fabric || opening) && <div className="wp-mock-stage-controls">
          {!opening && fabric && <button type="button" onClick={() => setShowFullPhoto(value => !value)}>
            {viewingPhoto ? 'Close photo' : 'Full photo'}
          </button>}
          {opening && <>
            <div className="wp-mock-toolbar" role="group" aria-label="Cutout tools">
              <button type="button" aria-expanded={panel === 'cutout'} aria-controls={toolsId + '-cutout'}
                onClick={() => togglePanel('cutout')}>Edit cutout</button>
              {fabric && <button type="button" aria-expanded={panel === 'fabric'} aria-controls={toolsId + '-fabric'}
                onClick={() => togglePanel('fabric')}>Adjust fabric</button>}
              <button type="button" aria-expanded={panel === 'export'} aria-controls={toolsId + '-export'}
                onClick={() => togglePanel('export')}>Export</button>
            </div>
            <div className="wp-mock-drawer wp-mock-cutout-fields" id={toolsId + '-cutout'} hidden={panel !== 'cutout'}>
              <label>Cutout name<input value={name} onChange={e => setName(e.target.value)} /></label>
              <label>Outside colour<input type="color" value={color} onChange={e => setColor(e.target.value)} /></label>
            </div>
            {fabric && <div className="wp-mock-drawer wp-mock-placement" id={toolsId + '-fabric'} hidden={panel !== 'fabric'}>
              <div className="wp-mock-placement-row">
                <select aria-label="Fabric adjustment" value={placementTool} onChange={event => setPlacementTool(event.target.value)}>
                  {Object.entries(placementTools).map(([key, tool]) => <option key={key} value={key}>{tool.short}</option>)}
                </select>
                <input type="range" aria-label={label} min={min} max={max} step={step} value={placementValue}
                  style={{ '--pct': percent + '%' }} onChange={e => {
                    setShowFullPhoto(false);
                    move(placementTool, e.target.value);
                  }} />
                <output>{valueLabel}</output>
              </div>
              <div className="wp-mock-placement-actions">
                {placementTool === 'zoom' && <>
                  <button type="button" aria-label="Zoom fabric out" disabled={placement.zoom <= minZoom}
                    onClick={() => setZoom(placement.zoom / 1.25)}>−</button>
                  <button type="button" aria-label="Zoom fabric in" disabled={placement.zoom >= maxZoom}
                    onClick={() => setZoom(placement.zoom * 1.25)}>+</button>
                </>}
                <button type="button" aria-label={viewingPhoto ? 'Back to mockup' : 'View full photo'}
                  aria-pressed={viewingPhoto} onClick={() => setShowFullPhoto(value => !value)}>
                  {viewingPhoto ? 'Mockup' : 'Full photo'}
                </button>
                <button type="button" aria-label="Reset placement" onClick={() => { setShowFullPhoto(false); setPlacement(initialPlacement); }}>Reset</button>
                <button type="button" aria-label="Remove fabric" onClick={() => selectFabric('')}>Remove</button>
              </div>
            </div>}
            <div className="wp-mock-drawer wp-mock-toolbar" id={toolsId + '-export'} hidden={panel !== 'export'}>
              <button type="button" aria-label="Save cutout to Gallery" disabled={!prepared || !!busy} onClick={saveGallery}>To Gallery</button>
              <button type="button" aria-label="Save cutout PNG" disabled={!prepared || !!busy}
                onClick={() => saveFile(prepared.cutout, 'cutout')}>Cutout PNG</button>
              <button type="button" aria-label="Save fabric mockup" disabled={!prepared?.mockup || !!busy || loadingFabric}
                onClick={() => saveFile(prepared.mockup, 'mockup')}>Mockup PNG</button>
            </div>
          </>}
        </div>}
        <div className="wp-mock-feedback">
          {loadingFabric && <p role="status">Opening fabric…</p>}
          {busy && <p role="status">{busy}</p>}
          {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.message}</p>}
        </div>
      </div>
      <div className="wp-mock-panel">
        <h3>Saved Gallery</h3>
        <div className="wp-mock-tools" role="group" aria-label="Saved Gallery categories">
          <button type="button" aria-pressed={tab === 'cutout'} onClick={() => setTab('cutout')}>Cutouts</button>
          <button type="button" aria-pressed={tab === 'fabric'} onClick={() => setTab('fabric')}>Fabrics</button>
        </div>
        <fieldset disabled={!!busy} className="wp-mock-library-controls">
          {tab === 'cutout' && currentOutline && <button type="button" aria-pressed={cutoutId === 'current'}
            onClick={() => selectCutout('current')}>Use current silhouette</button>}
          {tab === 'fabric' && <div className="wp-mock-source" role="group" aria-label="Fabric source">
            <button type="button" aria-pressed={fabricSource === 'wonder-pads'} onClick={() => setFabricSource('wonder-pads')}>Wonder Pads</button>
            <button type="button" aria-pressed={fabricSource === 'device'} onClick={() => setFabricSource('device')}>On this device</button>
          </div>}
          {tab === 'fabric' && fabricSource === 'wonder-pads' ? <window.WPFabricCatalogue selected={fabricId} onImport={importCatalogueFabric} />
            : <AssetLibrary key={tab} kind={tab} cards={cards} selected={tab === 'fabric' ? fabricId : cutoutId}
              onSelect={tab === 'fabric' ? selectFabric : selectCutout} onChange={reload} onNotice={tell} />}
          {tab === 'cutout' && <label className="wp-sil-upload wp-mock-file-import">Import library file
            <input type="file" accept=".json,application/json" aria-label="Import library file" onChange={importSite} />
          </label>}
        </fieldset>
      </div>
    </section>;
  }
  window.WPMockupStudio = MockupStudio;
})();
