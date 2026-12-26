import { powerSaveBlocker } from "electron";
import * as shared from "../src/awake.js";

export function awake() {
  let id;
  shared.awake(() => (id = powerSaveBlocker.start("prevent-app-suspension")), () => powerSaveBlocker.stop(id));
}
