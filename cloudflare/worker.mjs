/* SparkBop on Cloudflare: where the Worker starts. All it does is keep the anonymous counts at /count.php;
   how is in counts.mjs. wrangler.jsonc names this file, and says what else Cloudflare publishes. */
import { handle } from './counts.mjs';

export default {
  fetch(request, env) {
    return handle(request, env);
  },
};
