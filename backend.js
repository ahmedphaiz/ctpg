'use strict';
// Talks to the database. The key below is the public one: it only identifies the project.
// Every read and write is checked by the database against the person's login.
const PROJECT_URL = 'https://ieheusxrorapmnqsrndx.supabase.co', PUBLIC_KEY = 'sb_publishable_CIEUDVOWIdoW9EQBlrxuMw_JPiZf92p';
const Backend = (() => {
  const sb = supabase.createClient(PROJECT_URL, PUBLIC_KEY);
  const rows = { trips: new Map(), places: new Map(), reports: new Map() };
  const heard = {}; let channel, loaded = 0, loading, onEnd = () => { };
  const ok = ({ data, error }) => { if (error) throw error; return data; };
  const tell = c => heard[c]?.([...rows[c]].sort((a, b) => a[0] < b[0] ? -1 : 1));
  const put = (c, id, d) => { rows[c].set(id, d); tell(c); };

  async function load() {          // everything, 1000 rows at a time
    if (loading) return loading;
    return loading = (async () => {
      if (ok(await sb.rpc('is_member')) !== true) { await leave('Your access has been removed.'); return; }
      const fresh = { trips: new Map(), places: new Map(), reports: new Map() };
      for (let from = 0; ; from += 1000) {
        const part = ok(await sb.from('docs').select('coll,id,data').order('coll').order('id').range(from, from + 999));
        for (const r of part) fresh[r.coll].set(r.id, r.data);
        if (part.length < 1000) break;
      }
      for (const c in rows) { rows[c] = fresh[c]; tell(c); }
      loaded = Date.now();
    })().finally(() => { loading = null; });
  }
  function watch() {               // changes made by other people arrive as they happen
    let joined = false;
    channel = sb.channel('docs').on('postgres_changes', { event: '*', schema: 'public', table: 'docs' }, p => {
      const r = p.eventType === 'DELETE' ? p.old : p.new; if (!rows[r.coll]) return;
      if (p.eventType === 'DELETE') { rows[r.coll].delete(r.id); tell(r.coll); } else if (r.data) put(r.coll, r.id, r.data);
    }).subscribe(s => { if (s === 'SUBSCRIBED') { if (joined) load().catch(console.error); joined = true; } });
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && channel && Date.now() - loaded > 15000) load().catch(console.error); });
  setInterval(() => { if (!document.hidden && channel) load().catch(console.error); }, 120000);

  async function leave(message) {
    if (channel) { sb.removeChannel(channel); channel = null; }
    await sb.auth.signOut({ scope: 'local' }).catch(() => { }); onEnd(message || '');
  }
  sb.auth.onAuthStateChange(e => { if (e === 'SIGNED_OUT' && channel) { sb.removeChannel(channel); channel = null; onEnd('You have been signed out.'); } });

  return {
    session: async () => (await sb.auth.getSession()).data.session,
    signIn: async (email, password) => ok(await sb.auth.signInWithPassword({ email, password })),
    signOut: () => leave(), ended: fn => { onEnd = fn; },
    listen: (c, fn) => { heard[c] = fn; }, open: async () => { await load(); watch(); }, load,
    set: async (c, id, d) => { ok(await sb.from('docs').upsert({ coll: c, id, data: d })); put(c, id, d); },
    merge: async (c, id, d) => { if (ok(await sb.rpc('doc_merge', { p_coll: c, p_id: id, p_data: d })) !== true) throw { code: 'gone' }; put(c, id, { ...rows[c].get(id), ...d }); },
    remove: async (c, id) => { ok(await sb.from('docs').delete().eq('coll', c).eq('id', id)); rows[c].delete(id); tell(c); }
  };
})();
