import { db, esc, toast, throttled } from './common.js';

// Elenco delle domande del pubblico per una sessione, aggiornato in tempo reale.
// Usato dal pannello di gestione e dalla vista relatore (domande.html).
// Ordine: in evidenza, poi da rispondere dalla più vecchia, poi già risposte.
export function mountQuestions(root, sessionId, { large = false, onCount = null } = {}) {
  let rows = [], showAnswered = false, alive = true;
  try { showAnswered = localStorage.getItem('conexa-qa-showAnswered') === '1'; } catch {}

  root.innerHTML = `<div class="qa ${large ? 'qa-large' : ''}">
    <div class="qa-head"><h3>Domande dal pubblico <span class="qa-badge" data-qa="badge">0</span></h3>
      <label class="qa-toggle"><input type="checkbox" data-qa="toggle" ${showAnswered ? 'checked' : ''}> Mostra anche le risposte</label></div>
    <div class="qa-list" data-qa="list"><div class="qa-empty">Caricamento…</div></div></div>`;
  const list = root.querySelector('[data-qa="list"]');
  root.querySelector('[data-qa="toggle"]').onchange = (e) => {
    showAnswered = e.target.checked;
    try { localStorage.setItem('conexa-qa-showAnswered', showAnswered ? '1' : '0'); } catch {}
    render();
  };

  async function load() {
    if (!alive) return;
    const { data, error } = await db.from('audience_questions')
      .select('id,author,body,created_at,answered,answered_at,starred').eq('session_id', sessionId).order('created_at');
    if (!alive) return;
    if (error) { list.innerHTML = '<div class="qa-empty">Domande non disponibili: accedi come amministratore ed esegui database.sql aggiornato.</div>'; return; }
    rows = data || []; render();
  }
  const reload = throttled(load, 400);

  function render() {
    const open = rows.filter(r => !r.answered).length;
    root.querySelector('[data-qa="badge"]').textContent = open;
    onCount?.(open, rows.length);
    const sorted = [...rows].sort((a, b) =>
      (a.answered - b.answered) || (b.starred - a.starred) || (new Date(a.created_at) - new Date(b.created_at)));
    const visible = sorted.filter(r => showAnswered || !r.answered);
    if (!visible.length) {
      list.innerHTML = `<div class="qa-empty">${rows.length ? 'Tutte le domande hanno una risposta.' : 'Ancora nessuna domanda. Arrivano qui appena il pubblico le invia dopo il voto.'}</div>`;
      return;
    }
    list.innerHTML = visible.map(r => `<article class="qa-item ${r.answered ? 'done' : ''} ${r.starred ? 'star' : ''}" data-id="${r.id}">
      <div class="qa-meta"><strong>${esc(r.author || 'Anonimo')}</strong><span>${new Date(r.created_at).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}</span>${r.answered ? '<span class="qa-done">RISPOSTA</span>' : ''}</div>
      <p class="qa-body">${esc(r.body)}</p>
      <div class="qa-actions">
        <button class="btn mini" data-act="star" aria-pressed="${r.starred}" title="Metti in evidenza">${r.starred ? '★ In evidenza' : '☆ Evidenzia'}</button>
        <button class="btn mini ${r.answered ? '' : 'primary'}" data-act="answer">${r.answered ? 'Riapri' : '✓ Risposta data'}</button>
        <button class="btn mini danger" data-act="del" title="Elimina domanda">Elimina</button>
      </div></article>`).join('');
    list.querySelectorAll('.qa-item').forEach(item => {
      const row = rows.find(r => r.id === item.dataset.id);
      item.querySelectorAll('[data-act]').forEach(b => b.onclick = () => act(b.dataset.act, row));
    });
  }

  async function act(kind, row) {
    let error;
    if (kind === 'del') {
      // conferma inline (niente finestre di dialogo bloccanti durante il talk)
      const btn = list.querySelector(`.qa-item[data-id="${row.id}"] [data-act="del"]`);
      if (btn && !btn.dataset.armed) { btn.dataset.armed = '1'; btn.textContent = 'Confermi?'; setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = 'Elimina'; } }, 3000); return; }
      ({ error } = await db.rpc('delete_question', { p_id: row.id }));
      if (!error) rows = rows.filter(r => r.id !== row.id);
    } else {
      const args = kind === 'star' ? { p_id: row.id, p_starred: !row.starred } : { p_id: row.id, p_answered: !row.answered };
      ({ error } = await db.rpc('mark_question', args));
      if (!error) { if (kind === 'star') row.starred = !row.starred; else row.answered = !row.answered; }
    }
    if (error) { toast('Operazione non riuscita: serve l’accesso amministratore.'); return; }
    render();
  }

  const channel = db.channel(`qa-${sessionId}-${Math.random().toString(36).slice(2, 7)}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'audience_questions', filter: `session_id=eq.${sessionId}` }, reload)
    .subscribe();
  const timer = setInterval(() => { if (!document.hidden) reload(); }, 8000); // riserva se il realtime cade
  load();

  return { destroy() { alive = false; clearInterval(timer); db.removeChannel(channel); } };
}

export const QA_CSS = `
.qa{border-top:1px solid var(--line);margin-top:16px;padding-top:14px}
.qa-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:10px}
.qa-head h3{font:600 14px 'Space Grotesk';margin:0;display:flex;align-items:center;gap:8px}
.qa-badge{min-width:22px;height:22px;padding:0 6px;border-radius:11px;background:#ff456d22;border:1px solid #ff456d66;color:#ffc2cf;font:600 11px 'DM Sans';display:inline-grid;place-items:center}
.qa-toggle{font-size:11px;color:#9da8cc;display:flex;align-items:center;gap:6px;cursor:pointer}
.qa-list{display:grid;gap:9px}
.qa-empty{font-size:12px;color:#8d96b8;line-height:1.6;padding:12px;border:1px dashed var(--line);border-radius:10px}
.qa-item{border:1px solid var(--line);border-radius:12px;padding:12px 14px;background:#ffffff05}
.qa-item.star{border-color:#f6bd5477;background:#f6bd540d}
.qa-item.done{opacity:.55}
.qa-meta{display:flex;align-items:center;gap:9px;font-size:10px;color:#8d96b8;margin-bottom:6px}
.qa-meta strong{color:#cdd4f2;font-size:11px}
.qa-done{color:#a4f2dc;border:1px solid #53e1b744;border-radius:5px;padding:1px 5px;font-size:8px;letter-spacing:.08em}
.qa-body{margin:0 0 10px;font-size:13px;line-height:1.55;color:#eef1ff;white-space:pre-wrap;overflow-wrap:anywhere}
.qa-actions{display:flex;flex-wrap:wrap;gap:6px}
.qa .btn.mini{font-size:10px;padding:7px 10px}
.qa-large .qa-head h3{font-size:clamp(18px,1.8vw,26px)}
.qa-large .qa-body{font-size:clamp(20px,2.2vw,34px);line-height:1.4;margin-bottom:14px}
.qa-large .qa-meta{font-size:clamp(12px,1vw,15px)}.qa-large .qa-meta strong{font-size:clamp(14px,1.2vw,18px)}
.qa-large .qa-item{padding:clamp(16px,1.6vw,26px);border-radius:16px}
.qa-large .btn.mini{font-size:clamp(12px,1vw,15px);padding:10px 14px}
.qa-large .qa-empty{font-size:clamp(15px,1.3vw,20px)}
`;

export function injectQaCss() {
  if (document.getElementById('qa-css')) return;
  const style = document.createElement('style'); style.id = 'qa-css'; style.textContent = QA_CSS; document.head.appendChild(style);
}
