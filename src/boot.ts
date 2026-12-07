// Startup parameters (isolated data dir for tests, mute): must be imported first
// at entry — ES modules evaluate in import order, and `src/store` reads the
// library and player on import, so it must come after this.
// No-op in production runs when `host.params` is empty.
import { host } from "nsh";
import { Boot } from "zeo-native";

Boot.init(host.params as Parameters<typeof Boot.init>[0]);
