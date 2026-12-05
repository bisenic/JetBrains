import { connect, type ConnectionStatus, type PhoneToServer, type ServerToPhone } from '@sb/shared';

// T0 hello page: proves phone -> server -> screen works. T4 replaces it with the real controller.

const TOKEN_KEY = 'sb.token';

function element(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (!found) throw new Error(`#${id} is missing from index.html`);
  return found;
}

/** localStorage throws in some private modes: the game must still work, just without resume. */
function readToken(): string | undefined {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

function saveToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    // no resume in this browser session
  }
}

const statusEl = element('status');
const whoEl = element('who');
const socket = connect<ServerToPhone, PhoneToServer>('phone');

function onStatus(status: ConnectionStatus): void {
  statusEl.textContent = status;
  statusEl.dataset.status = status;
  // Per PROTOCOL.md the phone resends `join` with its token after every (re)connect.
  if (status === 'connected') socket.send('join', { name: 'Player', token: readToken() });
}

socket.onStatus(onStatus);
socket.on('welcome', ({ id, token, color }) => {
  saveToken(token);
  whoEl.textContent = `you are ${id}`;
  whoEl.style.color = color;
});
onStatus(socket.status);
