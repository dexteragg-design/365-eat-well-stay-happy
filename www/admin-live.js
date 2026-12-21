// Refresh the existing admin views while the dashboard is visible.
(() => {
  const panel = document.getElementById('admin');
  const select = document.getElementById('adminUser');
  if (!panel || !select) return;
  const tools = document.createElement('div');
  tools.innerHTML = `<div class="card"><h3>Live activity</h3>
    <p class="muted">Updates every 20 seconds while this dashboard is open.</p>
    <label><input type="checkbox" id="liveAuto" checked> Auto-refresh</label>
    <p id="liveStatus" class="muted" aria-live="polite">Waiting for refresh.</p>
    <label>Find a user</label><input id="liveSearch" type="search" placeholder="Search email or user ID">
    <button id="liveFollow" type="button">Follow selected user</button>
    <div id="liveFeed"></div></div>`;
  panel.insertBefore(tools, document.getElementById('refreshAdmin'));
  const el = id => document.getElementById(id);
  let users = new Map(), followed = new Map(), owner = null, running = null, signature = '';
  const allowed = () => !!(isAdmin && session?.user?.id);
  const visible = () => allowed() && !document.hidden && !panel.classList.contains('hidden');
  const label = u => `${u.email || 'Guest'} - ${u.user_id.slice(0, 8)}`;

  function reset() {
    users = new Map(); followed = new Map(); signature = '';
    select.replaceChildren(new Option('Select user', ''));
    el('liveFeed').replaceChildren(); el('liveSearch').value = '';
    el('liveStatus').textContent = 'Waiting for refresh.';
  }
  function renderUsers() {
    const selected = select.value, query = el('liveSearch').value.trim().toLowerCase();
    select.replaceChildren(new Option('Select user', ''));
    for (const u of users.values()) {
      if (!`${u.email || ''} ${u.user_id}`.toLowerCase().includes(query)) continue;
      select.add(new Option(label(u), u.user_id));
    }
    if ([...select.options].some(o => o.value === selected)) select.value = selected;
  }
  async function getUsers() {
    const rows = [];
    for (let offset = 0; ; offset += 200) {
      const result = await db.rpc('bloom_admin_user_list').order('user_id').range(offset, offset + 199);
      if (result.error) {
        if (offset) throw result.error;
        const fallback = await db.rpc('bloom_admin_user_list');
        if (fallback.error) throw fallback.error;
        return Array.isArray(fallback.data) ? fallback.data : [];
      }
      const page = Array.isArray(result.data) ? result.data : [];
      const seen = new Set(rows.map(u => u.user_id));
      const fresh = page.filter(u => u?.user_id && !seen.has(u.user_id));
      rows.push(...fresh);
      if (page.length < 200 || !fresh.length) break;
    }
    return rows;
  }
  function renderFeed() {
    const feed = el('liveFeed'); feed.replaceChildren();
    for (const [id, entry] of followed) {
      const card = document.createElement('div'); card.className = 'historyitem';
      const title = document.createElement('b'); title.textContent = entry.label; card.appendChild(title);
      const stop = document.createElement('button'); stop.className = 'ghost'; stop.textContent = 'Unfollow';
      stop.onclick = () => { followed.delete(id); renderFeed(); }; card.appendChild(stop);
      const info = document.createElement('p'); info.textContent = entry.error || (entry.changed ? 'Activity updated' : 'Following'); card.appendChild(info);
      for (const row of entry.rows || []) {
        const line = document.createElement('div');
        line.textContent = `${row.log_date || ''} · ${row.meal_name || 'Meal'} · ${row.status || ''}`;
        card.appendChild(line);
      }
      feed.appendChild(card);
    }
  }
  async function refresh(force = false) {
    if (!allowed() || (!force && !visible())) return;
    const current = session.user.id;
    if (owner !== current) { reset(); owner = current; }
    if (running) return running;
    running = (async () => {
      try {
        const rows = await getUsers();
        if (!allowed() || session.user.id !== current) return;
        const next = new Map(rows.filter(u => u?.user_id).map(u => [u.user_id, u]));
        const added = [...next.keys()].filter(id => !users.has(id)).length;
        const sig = JSON.stringify([...next].map(([id, u]) => [id, u.email]));
        const changed = sig !== signature; const hadUsers = users.size > 0;
        users = next; signature = sig;
        if (changed) renderUsers();
        el('liveStatus').textContent = `${users.size} users loaded · Updated ${new Date().toLocaleTimeString()}${hadUsers && added ? ` · ${added} new` : ''}`;
        const ids = [...followed.keys()];
        for (let i = 0; i < ids.length; i += 4) {
          await Promise.all(ids.slice(i, i + 4).map(async id => {
            const entry = followed.get(id); if (!entry) return;
            try {
              const result = await db.rpc('bloom_admin_history', { p_user_id: id });
              if (result.error) throw result.error;
              if (!allowed() || session.user.id !== current || followed.get(id) !== entry) return;
              const recent = (Array.isArray(result.data) ? result.data : [])
                .map(r => ({ log_date: r.log_date, meal_name: r.meal_name, status: r.status }))
                .sort((a,b) => String(b.log_date || '').localeCompare(String(a.log_date || '')) || String(a.meal_name || '').localeCompare(String(b.meal_name || ''))).slice(0, 5);
              const snapshot = JSON.stringify(recent);
              entry.changed = entry.snapshot !== undefined && entry.snapshot !== snapshot;
              entry.snapshot = snapshot; entry.rows = recent; entry.error = '';
            } catch { entry.error = 'Could not refresh this user.'; }
          }));
        }
        if (allowed() && session.user.id === current) renderFeed();
      } catch { if (allowed() && session.user.id === current) el('liveStatus').textContent = 'Refresh failed. Try again.'; }
    })().finally(() => { running = null; });
    return running;
  }
  loadAdminUsers = async () => refresh(true);
  el('refreshAdmin').textContent = 'Refresh now';
  el('refreshAdmin').onclick = () => refresh(true);
  el('liveSearch').oninput = renderUsers;
  el('liveFollow').onclick = () => {
    const id = select.value, user = users.get(id);
    if (!user || !allowed()) { el('liveStatus').textContent = 'Select a user to follow.'; return; }
    if (!followed.has(id)) followed.set(id, { label: label(user) });
    renderFeed(); refresh(true);
  };
  document.querySelector('[data-tab="admin"]')?.addEventListener('click', () => refresh(true));
  document.addEventListener('visibilitychange', () => { if (visible() && el('liveAuto').checked) refresh(); });
  setInterval(() => {
    if (owner && (!allowed() || session.user.id !== owner)) { reset(); owner = null; }
    if (visible() && el('liveAuto').checked) refresh();
  }, 20000);
})();
