import { tmpdir } from "node:os";
import { join } from "node:path";

/** Where API tests store uploaded files: the system's temp folder, emptied after each run (global-setup.ts). */
export const TEST_FILES_DIR = join(tmpdir(), "unitkeeper-test-files");
