// App shell — sidebar + topbar + route switcher
const readOverviewStore = (key, fallback) => {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '');
    return value ?? fallback;
  } catch (_) { return fallback; }
};
const overviewDate = (value) => {
  if (!value) return 'Recently';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString([], {month:'short', day:'numeric'});
};

const greetingFor = (hour) => hour < 5 ? 'Good evening' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

// Live counts for the sidebar card (fabrics, RTS pads) — refreshed whenever any screen saves something.
const useStudioCounts = () => {
  const read = () => {
    const fabrics = readOverviewStore('wp_prepared_fabrics', []);
    const listings = readOverviewStore('wp_rts_listings', []);
    return { fabrics: Array.isArray(fabrics) ? fabrics.length : 0, listings: Array.isArray(listings) ? listings.length : 0 };
  };
  const [counts, setCounts] = React.useState(read);
  React.useEffect(() => {
    const refresh = () => setCounts(read());
    const names = ['wp-fabrics-updated','wp-rts-listings-updated','wp-overview-updated','storage'];
    names.forEach(n => window.addEventListener(n, refresh));
    return () => names.forEach(n => window.removeEventListener(n, refresh));
  }, []);
  return counts;
};

// Top search: fabrics and RTS pads. Picking a result opens the right screen.
const GlobalSearch = ({onGoto}) => {
  const [q, setQ] = React.useState('');
  const [open, setOpen] = React.useState(false);
  const boxRef = React.useRef(null);
  React.useEffect(() => {
    const away = (e) => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, []);
  const term = q.trim().toLowerCase();
  const results = React.useMemo(() => {
    if (!term) return [];
    const has = (...vals) => vals.some(v => String(v || '').toLowerCase().includes(term));
    const out = [];
    const fabrics = readOverviewStore('wp_prepared_fabrics', []);
    (Array.isArray(fabrics) ? fabrics : []).forEach(f => { if (has(f.name, f.fileName, f.material, f.tags, f.category)) out.push({key:'f'+f.id, kind:'Fabric', title:f.name || f.fileName || 'Fabric', detail:f.material || 'Compress', go:()=>onGoto('fabric-prep', null, f.id)}); });
    const listings = readOverviewStore('wp_rts_listings', []);
    (Array.isArray(listings) ? listings : []).forEach(l => { if (has(l.title, l.fabricName, l.shape, l.padType, l.details)) out.push({key:'r'+l.id, kind:'RTS pad', title:l.title || l.fabricName || 'RTS pad', detail:l.fabricName || 'Ready-to-ship', go:()=>onGoto('fabric-prep', null, l.fabricId)}); });
    return out.slice(0, 8);
  }, [term, open]);
  const pick = (r) => { setOpen(false); setQ(''); r.go(); };
  return <div className="search wp-search" ref={boxRef}>
    <Icon name="search" className="ico-sm" style={{color:'var(--muted)'}}/>
    <input value={q} placeholder="Search fabrics, RTS pads…" aria-label="Search the studio"
      onChange={e=>{setQ(e.target.value); setOpen(true);}} onFocus={()=>setOpen(true)}
      onKeyDown={e=>{ if(e.key==='Escape'){setOpen(false); e.currentTarget.blur();} if(e.key==='Enter'&&results[0]) pick(results[0]); }}/>
    {open && term && <div className="wp-search-pop" role="listbox">
      {results.length ? results.map(r => <button type="button" key={r.key} className="wp-search-row" onClick={()=>pick(r)}><span className="wp-search-kind">{r.kind}</span><span className="wp-search-title">{r.title}</span><span className="wp-search-detail">{r.detail}</span></button>)
        : <div className="wp-search-empty">Nothing found for “{q.trim()}”.</div>}
    </div>}
  </div>;
};

const Overview = ({onGoto}) => {
  const [data, setData] = React.useState(() => ({
    fabrics:readOverviewStore('wp_prepared_fabrics', []),
    listings:readOverviewStore('wp_rts_listings', []),
    production:readOverviewStore('wp_production_summary', {total:0,cutoutsDone:0,processing:0,errored:0}),
  }));
  const refresh = React.useCallback(() => setData({
    fabrics:readOverviewStore('wp_prepared_fabrics', []),
    listings:readOverviewStore('wp_rts_listings', []),
    production:readOverviewStore('wp_production_summary', {total:0,cutoutsDone:0,processing:0,errored:0}),
  }), []);
  React.useEffect(() => {
    refresh();
    const events = ['wp-overview-updated','wp-rts-listings-updated','wp-fabrics-updated','storage'];
    events.forEach(name => window.addEventListener(name, refresh));
    return () => events.forEach(name => window.removeEventListener(name, refresh));
  }, [refresh]);

  const fabrics = Array.isArray(data.fabrics) ? data.fabrics : [];
  const listings = Array.isArray(data.listings) ? data.listings : [];
  const readyFabrics = fabrics.filter(f => f.status === 'ready' || !!f.compressedUrl);
  const activeFabrics = fabrics.filter(f => f.status === 'compressing' || f.status === 'analyzing');
  const fabricIdsWithListings = new Set(listings.map(item => item.fabricId).filter(Boolean));
  const awaitingRts = readyFabrics.filter(f => !fabricIdsWithListings.has(f.id));
  const production = data.production || {};
  const needsAttention = Number(production.errored || 0) + activeFabrics.length;
  const activities = [
    ...listings.slice(0, 3).map(item => ({key:`listing-${item.id}`, icon:'tag', title:`RTS pad created · ${item.title || item.fabricName || 'Untitled pad'}`, detail:item.fabricName || 'Saved fabric', date:overviewDate(item.createdAt)})),
    ...fabrics.slice(0, 3).map(item => ({key:`fabric-${item.id}`, icon:'scissors', title:`Fabric ready · ${item.name || item.fileName || 'Untitled fabric'}`, detail:item.material || 'Prepared fabric', date:overviewDate(item.createdAt)})),
  ].slice(0, 5);

  return <div className="overview-page">
    <div className="page-heading overview-heading">
      <div><div className="eyebrow"><Icon name="home" className="ico-sm"/> Studio · Overview</div><h1 className="serif">{greetingFor(new Date().getHours())}, Nilam.</h1><p className="muted">A live view of what is ready, what needs attention, and where to continue your Wonder Pads workflow.</p></div>
      <div className="row overview-actions"><button type="button" className="btn btn-blush" onClick={()=>onGoto('generator')}><Icon name="sparkles" className="ico-sm"/> Remove backgrounds</button><button type="button" className="btn btn-ghost" onClick={()=>onGoto('fabric-prep')}><Icon name="scissors" className="ico-sm"/> Compress & Rename</button></div>
    </div>

    <div className="overview-stat-grid">
      <button type="button" className="overview-stat-card" onClick={()=>onGoto('generator')}><span className="overview-stat-label">Cutouts ready</span><strong>{Number(production.cutoutsDone || 0)}</strong><span className="overview-stat-detail">{Number(production.processing || 0) ? `${production.processing} removing now` : 'In BG Remove right now'} <Icon name="scissors" className="ico-sm"/></span></button>
      <button type="button" className="overview-stat-card" onClick={()=>onGoto('fabric-prep')}><span className="overview-stat-label">Fabrics ready</span><strong>{readyFabrics.length}</strong><span className="overview-stat-detail">{activeFabrics.length ? `${activeFabrics.length} preparing` : 'Ready for shop naming'} <Icon name="scissors" className="ico-sm"/></span></button>
      <button type="button" className="overview-stat-card" onClick={()=>onGoto('fabric-prep')}><span className="overview-stat-label">RTS pads created</span><strong>{listings.length}</strong><span className="overview-stat-detail">Create from a saved fabric <Icon name="tag" className="ico-sm"/></span></button>
      <button type="button" className={'overview-stat-card'+(needsAttention ? ' attention' : '')} onClick={()=>onGoto(needsAttention ? 'generator' : 'fabric-prep')}><span className="overview-stat-label">Needs attention</span><strong>{needsAttention}</strong><span className="overview-stat-detail">{needsAttention ? 'Processing or failed items' : 'Everything is in good shape'} <Icon name={needsAttention ? 'refresh' : 'check'} className="ico-sm"/></span></button>
    </div>

    <section className="overview-continue">
      <div><div className="eyebrow"><Icon name="sparkles" className="ico-sm"/> Continue your workflow</div><div className="serif overview-continue-title">{awaitingRts.length ? `Finish ${awaitingRts[0].name || 'your next fabric'} as an RTS pad.` : readyFabrics.length ? 'Your fabric library is ready for the next listing.' : 'Start with your first product photo or fabric.'}</div><p className="muted small">{awaitingRts.length ? 'The saved fabric name and preview will already be waiting in the Create RTS Pad tab.' : readyFabrics.length ? 'Open Compress & Rename to edit a fabric, create a ready-made pad, or prepare another print.' : 'The Overview will update as soon as you upload and save work.'}</p></div>
      <button type="button" className="btn btn-primary" onClick={()=>onGoto(awaitingRts.length || readyFabrics.length ? 'fabric-prep' : 'generator')}>{awaitingRts.length ? 'Create RTS pad' : readyFabrics.length ? 'Open Compress & Rename' : 'Start creating'} <Icon name="chevronRight" className="ico-sm"/></button>
    </section>

    <div className="overview-two-col">
      <section className="overview-panel"><div className="row between"><div><div className="serif overview-panel-title">Recent activity</div><div className="muted small">Updates from your saved work.</div></div><span className="pill pill-sage"><Icon name="check" className="ico-sm"/> Live</span></div>{activities.length ? <div className="overview-activity-list">{activities.map(item=><div className="overview-activity" key={item.key}><div className="overview-activity-icon"><Icon name={item.icon} className="ico-sm"/></div><div><strong>{item.title}</strong><span>{item.detail}</span></div><time>{item.date}</time></div>)}</div> : <div className="overview-empty-inline"><Icon name="sparkles" className="ico-lg"/><span>Your activity will appear here as you save work.</span></div>}</section>
      <section className="overview-panel"><div className="row between"><div><div className="serif overview-panel-title">Fabric-to-RTS queue</div><div className="muted small">Prepared fabrics that do not have a pad yet.</div></div><span className="pill">{awaitingRts.length} waiting</span></div>{awaitingRts.length ? <div className="overview-queue-list">{awaitingRts.slice(0,4).map(item=><div className="overview-queue-item" key={item.id}><div className="overview-fabric-thumb">{item.compressedUrl ? <img src={item.compressedUrl} alt=""/> : <Icon name="photo" className="ico-sm"/>}</div><div className="overview-queue-copy"><strong>{item.name || item.fileName || 'Untitled fabric'}</strong><span>{item.material || 'Prepared fabric'} · {item.category || 'Unsorted'}</span></div><button type="button" className="btn btn-blush" onClick={()=>onGoto('fabric-prep',null,item.id)}>Create RTS Pad</button></div>)}</div> : <div className="overview-empty-inline"><Icon name="tag" className="ico-lg"/><span>All ready fabrics have an RTS pad, or none are prepared yet.</span></div>}</section>
    </div>

  </div>;
};

const patternPathFor = (nodes=[]) => { if(nodes.length<3)return ''; let d=`M ${nodes[0].x} ${nodes[0].y}`; for(let i=0;i<nodes.length;i++){const a=nodes[i],b=nodes[(i+1)%nodes.length]; if(a.kind==='sharp'&&b.kind==='sharp') d+=` L ${b.x} ${b.y}`; else {const c1=a.kind==='smooth'?a.handleOut:a,c2=b.kind==='smooth'?b.handleIn:b; d+=` C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${b.x} ${b.y}`;}} return d+' Z'; };
const PatternJoiner = ({parts,onClose}) => {
  const [pieces,setPieces]=React.useState(()=>parts.map((part,i)=>({part,x:260+i*220,y:380,rotation:0,scale:.42,flipX:1,flipY:1})));
  const [active,setActive]=React.useState(0),drag=React.useRef(null),svgRef=React.useRef(null);
  const update=(patch)=>setPieces(cur=>cur.map((p,i)=>i===active?{...p,...patch}:p));
  const pointer=(e)=>{const r=svgRef.current.getBoundingClientRect();return{x:(e.clientX-r.left)/r.width*1000,y:(e.clientY-r.top)/r.height*800};};
  const down=(e,i)=>{e.stopPropagation();setActive(i);const p=pointer(e);drag.current={i,start:p,origin:{x:pieces[i].x,y:pieces[i].y}};e.currentTarget.setPointerCapture?.(e.pointerId);};
  const move=(e)=>{if(!drag.current)return;const p=pointer(e),d=drag.current;setPieces(cur=>cur.map((piece,i)=>i===d.i?{...piece,x:d.origin.x+p.x-d.start.x,y:d.origin.y+p.y-d.start.y}:piece));};
  const up=()=>{drag.current=null;};
  const transform=(piece)=>`translate(${piece.x} ${piece.y}) rotate(${piece.rotation}) scale(${piece.scale*piece.flipX} ${piece.scale*piece.flipY}) translate(-360 -640)`;
  const exportJoined=()=>{const groups=pieces.map((piece,i)=>{const safeId=(piece.part.name||('part-'+(i+1))).replace(/[^a-z0-9_-]+/gi,'-').toLowerCase();return `<g id="${safeId}" transform="${transform(piece)}"><path d="${patternPathFor(piece.part.nodes)}" fill="none" stroke="#6d334b" stroke-width="4"/></g>`;}).join('');const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 800"><title>Joined Wonder Pads pattern</title>${groups}</svg>`;const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));a.download='wonder-pads-joined-pattern.svg';a.click();};
  const piece=pieces[active];
  return <div className="pattern-joiner-overlay"><div className="pattern-joiner-card">
    <div className="row between pattern-joiner-head"><div><div className="eyebrow">Pattern workspace</div><h2 className="serif">Join PDF pattern parts</h2><p className="muted small">Drag each part into place, then rotate, resize, or flip the selected piece.</p></div><button className="icon-btn" onClick={onClose}><Icon name="x" className="ico-sm"/></button></div>
    <div className="pattern-joiner-tools"><span>Selected: {piece?.part?.name||'Part'}</span><button onClick={()=>update({rotation:(piece?.rotation||0)-1})}>↶ Rotate</button><button onClick={()=>update({rotation:(piece?.rotation||0)+1})}>↷ Rotate</button><button onClick={()=>update({scale:Math.max(.1,(piece?.scale||.42)-.02)})}>− Size</button><button onClick={()=>update({scale:Math.min(1.5,(piece?.scale||.42)+.02)})}>＋ Size</button><button onClick={()=>update({flipX:(piece?.flipX||1)*-1})}>↔ Flip</button><button onClick={()=>update({flipY:(piece?.flipY||1)*-1})}>↕ Flip</button></div>
    <svg ref={svgRef} className="pattern-joiner-canvas" viewBox="0 0 1000 800" onPointerMove={move} onPointerUp={up} onPointerCancel={up}><defs><pattern id="join-grid" width="25" height="25" patternUnits="userSpaceOnUse"><path d="M25 0H0V25" fill="none" stroke="#8d687e" strokeOpacity=".10"/></pattern></defs><rect width="1000" height="800" fill="url(#join-grid)"/>{pieces.map((p,i)=><g key={p.part.id||i} transform={transform(p)} onPointerDown={e=>down(e,i)} style={{cursor:'grab'}}><path d={patternPathFor(p.part.nodes)} fill={i===active?'#f2c9dd':'#f8e6ef'} fillOpacity=".62" stroke={i===active?'#703454':'#b883a3'} strokeWidth="5" vectorEffect="non-scaling-stroke"/></g>)}</svg>
    <div className="row between pattern-joiner-foot"><span className="muted small">Parts remain separate editable paths inside one SVG.</span><div className="row"><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-blush" onClick={exportJoined} disabled={!pieces.length}><Icon name="download" className="ico-sm"/> Export joined SVG</button></div></div>
  </div></div>;
};

const App = () => {
  const storedScreen = localStorage.getItem('wp_screen') || 'home';
  const initial = ['rts','builder'].includes(storedScreen) ? 'home' : storedScreen;
  const [screen, setScreen] = React.useState(initial);
  const [handoffPresetId, setHandoffPresetId] = React.useState(null);
  const [handoffFabricId, setHandoffFabricId] = React.useState(null);
  const [handoffSilhouette, setHandoffSilhouette] = React.useState(null);
  const counts = useStudioCounts();
  const [storageWarning, setStorageWarning] = React.useState('');
  const [moreOpen, setMoreOpen] = React.useState(false);
  // "Join pattern parts" (Silhouette) used to live on the Saved Gallery page. It now opens from the menu
  // whenever two or more pattern parts have been saved in Silhouette Studio.
  const readPatternParts = () => { try { const v=JSON.parse(localStorage.getItem('wp-silhouette-parts-v1')||'[]'); return Array.isArray(v)?v:[]; } catch (_) { return []; } };
  const [patternParts, setPatternParts] = React.useState(readPatternParts);
  const [joiningPatterns, setJoiningPatterns] = React.useState(false);
  React.useEffect(() => {
    const sync = () => setPatternParts(readPatternParts());
    window.addEventListener('wp-silhouette-parts-updated', sync);
    window.addEventListener('storage', sync);
    return () => { window.removeEventListener('wp-silhouette-parts-updated', sync); window.removeEventListener('storage', sync); };
  }, []);
  React.useEffect(() => {
    const on = (e) => setStorageWarning(String(e.detail || 'Storage on this device is full.'));
    window.addEventListener('wp-storage-warning', on);
    return () => window.removeEventListener('wp-storage-warning', on);
  }, []);
  const [canInstall, setCanInstall] = React.useState(!!window.__deferredInstallPrompt);
  const [installed, setInstalled] = React.useState(window.matchMedia('(display-mode: standalone)').matches);

  React.useEffect(()=>{ localStorage.setItem('wp_screen', screen); }, [screen]);

  React.useEffect(() => {
    const onAvail = () => setCanInstall(true);
    const onInst  = () => { setCanInstall(false); setInstalled(true); };
    window.addEventListener('wp-install-available', onAvail);
    window.addEventListener('wp-installed', onInst);
    return () => {
      window.removeEventListener('wp-install-available', onAvail);
      window.removeEventListener('wp-installed', onInst);
    };
  }, []);

  const promptInstall = async () => {
    const p = window.__deferredInstallPrompt;
    if (!p) return;
    p.prompt();
    try { await p.userChoice; } catch(e){}
    window.__deferredInstallPrompt = null;
    setCanInstall(false);
  };

  const goto = (s, presetId, fabricId, silhouetteItem) => {
    if (s === 'rts') s = 'fabric-prep';
    setHandoffPresetId(presetId || null);
    setHandoffFabricId(fabricId || null);
    setHandoffSilhouette(silhouetteItem || null);
    setScreen(s);
    setMoreOpen(false);
    window.scrollTo({top:0, behavior:'smooth'});
  };

  const nav = [
    { grp:'Navigate', items:[
      { id:'home', name:'Overview', icon:'home' },
    ]},
    { grp:'Workstations', items:[
      { id:'generator', name:'BG Remove', icon:'sparkles' },
      { id:'fabric-prep', name:'Compress', icon:'scissors' },
      { id:'resize', name:'Resize', icon:'layout' },
      { id:'silhouette', name:'Silhouette Studio', icon:'template' },
      { id:'gallery', name:'Saved Gallery', icon:'photo' },
    ]},
  ];

  const screenLabel = screen === 'fabric-prep' ? 'Compress'
    : screen === 'home' ? 'Overview'
    : screen === 'gallery' ? 'Saved Gallery'
    : screen === 'silhouette' ? 'Silhouette Studio'
    : screen === 'resize' ? 'Resize Studio'
    : 'BG Remove';

  return (
    <div className="app-bg" style={{minHeight:'100vh'}}>
      <aside className="sidebar">
        <div className="row" style={{gap:12, marginBottom:6}}>
          <div className="logo-mark"><RoseLogo size={28}/></div>
          <div>
            <div className="brand-name">Wonder Pads</div>
            <div className="brand-sub">Reusables · Studio</div>
          </div>
        </div>

        {nav.map(grp => (
          <div key={grp.grp} className="wp-nav-group">
            <div className="nav-group-title">{grp.grp}</div>
            {grp.items.map(item => (
              <div key={item.id}
                   className={'nav-item'+(screen===item.id?' active':'')}
                   style={item.disabled?{opacity:.5, cursor:'default'}:{}}
                   onClick={()=>{ if(!item.disabled) goto(item.id); }}>
                <Icon name={item.icon} className="ico"/>
                <span style={{flex:1}}>{item.name}</span>
              </div>
            ))}
          </div>
        ))}

        {patternParts.length >= 2 && <div className="wp-nav-group">
          <div className="nav-group-title">Patterns</div>
          <div className="nav-item" role="button" tabIndex={0} onClick={()=>setJoiningPatterns(true)} onKeyDown={e=>{if(e.key==='Enter')setJoiningPatterns(true);}}>
            <Icon name="layers" className="ico"/>
            <span style={{flex:1}}>Join {patternParts.length} pattern parts</span>
          </div>
        </div>}

        <div className="side-footer">
          <div className="t">Your studio so far</div>
          <div style={{opacity:.85, fontSize:11.5}}>{counts.fabrics} fabric{counts.fabrics===1?'':'s'} · {counts.listings} RTS pad{counts.listings===1?'':'s'}</div>
        </div>
      </aside>

      <main className="main">
        <div className="topbar">
          <div className="crumbs">
            <span>Studio</span>
            <span className="sep">›</span>
            <span className="now">{screenLabel}</span>
          </div>
          <div className="top-actions">
            <GlobalSearch onGoto={goto}/>
            <button type="button" className="wp-studio-menu" aria-label="Studio menu" aria-expanded={moreOpen} onClick={()=>setMoreOpen(value=>!value)}><Icon name="dot3" className="ico"/></button>
            {canInstall && (
              <button className="btn btn-blush" style={{padding:'8px 14px', fontSize:12.5}} onClick={promptInstall} title="Install this app on your device">
                <Icon name="download" className="ico-sm"/> Install app
              </button>
            )}
            {installed && !canInstall && (
              <span className="pill pill-sage" title="Running as installed app"><Icon name="check" className="ico-sm"/> Installed</span>
            )}
            <div className="avatar" title="Nilam">N</div>
          </div>
        </div>

        {storageWarning && <div className="wp-storage-banner" role="alert"><span>{storageWarning}</span><button type="button" onClick={()=>setStorageWarning('')} aria-label="Dismiss">×</button></div>}
        {screen==='home'     && <Overview onGoto={goto}/>} 
        {screen==='generator' && <ProductionGenerator initialPresetId={handoffPresetId} onGoto={goto}/>} 
        {screen==='fabric-prep' && <FabricPrep onGoto={goto} initialFabricId={handoffFabricId}/>} 
        {['silhouette','gallery'].includes(screen) && window.SilhouetteStudioPage && React.createElement(window.SilhouetteStudioPage,{key:screen,item:handoffSilhouette,onGoto:goto,initialMode:screen==='gallery'?'cutout':'silhouette'})}
        {screen==='resize' && window.ResizeStudioPage && React.createElement(window.ResizeStudioPage)} 
      </main>

      <nav className="wp-tabbar" aria-label="Main menu">
        {[['generator','BG Remove','sparkles'],['fabric-prep','Compress','scissors'],['resize','Resize','layout'],['silhouette','Silhouette','template']].map(([id,label,icon]) =>
          <button type="button" key={id} className={screen===id?'active':''} onClick={()=>goto(id)}><Icon name={icon} className="ico"/><span>{label}</span></button>)}
      </nav>
      {moreOpen && <div className="wp-more-back" onClick={()=>setMoreOpen(false)}>
        <div className="wp-more-sheet" onClick={e=>e.stopPropagation()} role="menu">
          {[['home','Overview','home'],['gallery','Saved Gallery','photo']].map(([id,label,icon]) =>
            <button type="button" key={id} className={screen===id?'active':''} onClick={()=>goto(id)}><Icon name={icon} className="ico"/><span>{label}</span></button>)}
          {patternParts.length >= 2 && <button type="button" onClick={()=>{setMoreOpen(false);setJoiningPatterns(true);}}><Icon name="layers" className="ico"/><span>Join {patternParts.length} pattern parts</span></button>}
          {canInstall && <button type="button" onClick={()=>{setMoreOpen(false);promptInstall();}}><Icon name="download" className="ico"/><span>Install app</span></button>}
        </div>
      </div>}
      {joiningPatterns && <PatternJoiner parts={patternParts} onClose={()=>setJoiningPatterns(false)} />}
    </div>
  );
};

ReactDOM.createRoot(document.getElementById('root')).render(<App/>);
