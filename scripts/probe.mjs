import { once } from 'node:events';
import { connections } from '../server/client.mjs';

try {
  const signal = AbortSignal.timeout(5000);
  for await (const socket of connections({ signal })) {
    socket.write('ping\n');
    const [reply] = await once(socket, 'data', { signal });
    console.log(reply.toString().trim());
    break;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
