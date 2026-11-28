/**
 * Run the stand-in magenta on this machine, with a little talk already in it.
 *
 *   npm run standin                       # the stand-in, on port 4900
 *   GATEWAY=1 MAGENTA_URL=http://127.0.0.1:4900 npm run dev
 *
 * Then open the game, and to be somebody: /standin/signin/justin
 */
import { standIn } from "../src/server/standin";

const magenta = standIn();
magenta.say("general", "justin", "Is anybody down here?");
magenta.say("general", "magent", "I am. Mind the **stalagmites**: they were here first.");
magenta.say("magentoid", "skyler", "what if every step played a note of a song?");
magenta.say("magentoid", "blu", "Then the tune needs a lineage. See [[Shady Grove]].");
magenta.say("ops", "re", "The backups ran. I checked the log, not the dashboard.");
magenta.setBusy("magentoid", [{ emergent: "magent", doing: "running a command" }]);
magenta.events.push({ id: "e1", created_at: new Date().toISOString(), type: "deploy", server: "hunter", state: "finished", by: "justin", note: "" });

const { url } = await magenta.listen(Number(process.env.STANDIN_PORT ?? 4900));
console.log(`the stand-in magenta is at ${url}`);
