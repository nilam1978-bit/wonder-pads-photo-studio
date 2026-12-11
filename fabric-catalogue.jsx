(() => {
  const { useEffect, useState } = React;
  const endpoint = '/api/fabric-library';
  const pageSize = 12;

  async function request(options, query = '') {
    const response = await fetch(endpoint + query, { cache: 'no-store', ...options });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      const error = new Error(payload.error || 'Could not connect to the Wonder Pads catalogue.');
      error.status = response.status;
      throw error;
    }
    return response;
  }

  function FabricCatalogue({ selected, onImport }) {
    const [catalogue, setCatalogue] = useState(null);
    const [locked, setLocked] = useState(false);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [search, setSearch] = useState('');
    const [limit, setLimit] = useState(pageSize);
    const [importing, setImporting] = useState('');

    async function load(signal) {
      setLoading(true);
      setError('');
      try {
        const response = await request({ signal });
        const data = await response.json();
        if (!Array.isArray(data.fabrics)) throw new Error('Could not open the Wonder Pads catalogue.');
        setCatalogue(data.fabrics);
        setLocked(false);
      } catch (error) {
        if (error.name === 'AbortError') return;
        setCatalogue(null);
        setLocked(error.status === 401);
        if (error.status !== 401) setError(error.message);
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    }

    useEffect(() => {
      const controller = new AbortController();
      load(controller.signal);
      return () => controller.abort();
    }, []);

    async function unlock(event) {
      event.preventDefault();
      const form = event.currentTarget;
      const key = new FormData(form).get('accessKey');
      form.reset();
      setLoading(true);
      setError('');
      try {
        await request({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }) });
        await load();
      } catch (error) {
        setError(error.message);
        setLoading(false);
      }
    }

    function imageQuery(id) {
      return '?image=' + encodeURIComponent(id);
    }

    async function choose(fabric) {
      setImporting(fabric.id);
      setError('');
      try {
        const response = await request(undefined, imageQuery(fabric.id));
        await onImport(fabric, await response.blob());
      } catch (error) {
        if (error.status === 401) {
          setCatalogue(null);
          setLocked(true);
        }
        setError(error.message || 'Could not import this fabric.');
      } finally {
        setImporting('');
      }
    }

    const needle = search.trim().toLowerCase();
    const matches = catalogue?.filter(fabric => [fabric.name, fabric.category].some(
      value => String(value || '').toLowerCase().includes(needle)
    )) || [];

    return <div className="wp-mock-catalogue">
      {error && <p role="alert">{error}</p>}
      {locked && <form className="wp-mock-gallery-tools" onSubmit={unlock}>
        <input type="password" name="accessKey" aria-label="Catalogue access key" placeholder="Catalogue key" autoComplete="off" required />
        <button type="submit" disabled={loading}>Unlock</button>
      </form>}
      {loading && <p role="status">Opening Wonder Pads fabrics…</p>}
      {!loading && !locked && !catalogue && <button type="button" onClick={() => load()}>Try again</button>}
      {catalogue && <>
        <input className="wp-mock-catalogue-search" type="search" aria-label="Search Wonder Pads fabrics"
          placeholder="Search name or category" value={search} onChange={event => { setSearch(event.target.value); setLimit(pageSize); }} />
        {matches.length ? <ul className="wp-mock-cards wp-mock-live-cards">
          {matches.slice(0, limit).map(fabric => <li key={fabric.id}>
            <button type="button" className="wp-mock-card" aria-pressed={selected === 'site-live:' + fabric.id}
              disabled={!!importing} onClick={() => choose(fabric)}>
              <img src={endpoint + imageQuery(fabric.id)} alt="" loading="lazy" />
              <span>{importing === fabric.id ? 'Importing…' : fabric.name}</span>
            </button>
          </li>)}
        </ul> : <p>{search ? 'No matching fabrics.' : 'No fabrics listed.'}</p>}
        {limit < matches.length && <button type="button" onClick={() => setLimit(n => n + pageSize)}>Show more</button>}
      </>}
    </div>;
  }
  window.WPFabricCatalogue = FabricCatalogue;
})();
