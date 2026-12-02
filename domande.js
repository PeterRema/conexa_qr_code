import { db, configured, $, esc, loadPoll, currentSession, throttled } from './common.js';
import { mountQuestions, injectQaCss } from './qa.js';

// Vista relatore: domande.html?p=<codice>
// Segue la votazione in corso del sondaggio e mostra le domande del pubblico a caratteri grandi.
injectQaCss();
const slug = new URLSearchParams(location.search).get('p');
let poll = null, session = null, board = null, boardId = null, started = false;

if (!configured) message('Configura config.js e database.sql prima di usare questa pagina.');
else if (!slug) message('Manca il sondaggio nel link: usa domande.html?p=<codice> (lo trovi nella gestione, scheda Modelli e link).');
else boot();

async function boot() {
  poll = await loadPoll(slug);
  if (!poll) return message(`Il sondaggio “${esc(slug)}” non esiste.`);
  $('title').textContent = poll.name; document.title = `Domande · ${poll.name}`;
  await checkAuth();
  db.auth.onAuthStateChange(() => checkAuth());
}

async function checkAuth() {
  const { data: { session: auth } } = await db.auth.getSession();
  if (!auth) { stopBoard(); $('login').classList.remove('hidden'); $('state').textContent = 'Accesso richiesto'; return; }
  const { data } = await db.rpc('is_admin');
  if (data !== true) { stopBoard(); $('login').classList.add('hidden'); return message('Questo account non ha i permessi per leggere le domande.'); }
  $('login').classList.add('hidden'); $('message').classList.add('hidden');
  if (!started) {
    started = true;
    db.channel(`speaker-${slug}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'poll_sessions', filter: `poll_slug=eq.${slug}` }, refresh)
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'poll_sessions' }, refresh)
      .subscribe();
    setInterval(() => { if (!document.hidden) refresh(); }, 6000);
  }
  await refreshNow();
}

const refresh = throttled(refreshNow, 300);
async function refreshNow() {
  session = await currentSession(slug);
  $('state').textContent = !session ? 'Nessuna votazione avviata' : session.status === 'open' ? '● Votazione aperta' : 'Votazione chiusa';
  const id = session?.id || null;
  if (id === boardId) return;
  stopBoard(); boardId = id;
  if (!id) { $('board').innerHTML = '<div class="qa-empty" style="font-size:16px">Avvia la votazione di questo sondaggio: le domande del pubblico compariranno qui.</div>'; return; }
  board = mountQuestions($('board'), id, { large: true, onCount: (open) => { document.title = `${open ? `(${open}) ` : ''}Domande · ${poll.name}`; } });
}
function stopBoard() { board?.destroy(); board = null; boardId = null; $('board').innerHTML = ''; }

$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault(); $('loginButton').disabled = true; $('loginError').textContent = '';
  const { error } = await db.auth.signInWithPassword({ email: $('email').value, password: $('password').value });
  $('loginButton').disabled = false;
  if (error) $('loginError').textContent = 'Accesso non riuscito. Controlla email e password.';
});

function message(text) { $('message').classList.remove('hidden'); $('messageText').innerHTML = text; $('state').textContent = 'Non disponibile'; }
