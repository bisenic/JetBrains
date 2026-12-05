import { connect, type AdminToServer, type ConnectionStatus, type ServerToAdmin } from '@sb/shared';

// T0 hello page. T10 builds the real operator panel here.

const statusEl = document.getElementById('status');
if (!statusEl) throw new Error('#status is missing from index.html');

const socket = connect<ServerToAdmin, AdminToServer>('admin');

function onStatus(status: ConnectionStatus): void {
  if (!statusEl) return;
  statusEl.textContent = status;
  statusEl.dataset.status = status;
}

socket.onStatus(onStatus);
onStatus(socket.status);
