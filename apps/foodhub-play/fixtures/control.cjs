// This script is copied next to the owner-only control socket by run.sh.
const net = require('node:net');
const client = net.createConnection(__dirname + '/control.sock');
client.on('connect', () => client.write(process.argv[2] || ''));
client.setTimeout(4000, () => client.destroy(new Error('Fixture control timed out')));
client.on('data', (reply) => {
  if (reply.toString() !== 'ok') process.exitCode = 1;
});
client.on('error', () => { process.exitCode = 1; });
