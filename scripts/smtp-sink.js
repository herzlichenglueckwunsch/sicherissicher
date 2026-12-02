'use strict';
/**
 * Winziger SMTP-Server, der alles annimmt und nichts zustellt.
 * Nur fuer den Selbsttest: damit laesst sich der ausgehende Relay-Weg
 * vollstaendig pruefen, ohne echte Zugangsdaten und ohne dass eine Mail
 * das Geraet verlaesst.
 *
 * Kein Teil des Produktivbetriebs.
 */
const net = require('net');

function start(port = 0) {
  const messages = [];

  const server = net.createServer((socket) => {
    let buffer = '';
    let inData = false;
    let current = { mailFrom: null, rcpt: [], data: '' };

    const say = (line) => socket.write(line + '\r\n');
    say('220 sink ESMTP bereit');

    const pump = () => {
      for (;;) {
        if (inData) {
          const end = buffer.indexOf('\r\n.\r\n');
          if (end === -1) return;
          current.data = buffer.slice(0, end);
          messages.push(current);
          current = { mailFrom: null, rcpt: [], data: '' };
          buffer = buffer.slice(end + 5);
          inData = false;
          say('250 OK angenommen');
          continue;
        }

        const nl = buffer.indexOf('\r\n');
        if (nl === -1) return;
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 2);
        const cmd = line.toUpperCase();

        if (cmd.startsWith('EHLO') || cmd.startsWith('HELO')) {
          // Bewusst OHNE STARTTLS und OHNE AUTH, damit nodemailer direkt sendet.
          socket.write('250-sink\r\n250 SIZE 26214400\r\n');
        } else if (cmd.startsWith('MAIL FROM')) {
          current.mailFrom = line.slice(line.indexOf(':') + 1).trim();
          say('250 OK');
        } else if (cmd.startsWith('RCPT TO')) {
          current.rcpt.push(line.slice(line.indexOf(':') + 1).trim());
          say('250 OK');
        } else if (cmd === 'DATA') {
          inData = true;
          say('354 Weiter, Ende mit <CRLF>.<CRLF>');
        } else if (cmd === 'QUIT') {
          say('221 Tschuess');
          socket.end();
          return;
        } else {
          say('250 OK');
        }
      }
    };

    socket.on('data', (chunk) => { buffer += chunk.toString('utf8'); pump(); });
    socket.on('error', () => { /* Abbrueche sind hier egal */ });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      resolve({
        port: server.address().port,
        messages,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

module.exports = { start };
