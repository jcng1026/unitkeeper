import { cleanup, configure } from "@testing-library/react";
import { afterEach } from "vitest";
import "./i18n.ts";

afterEach(() => cleanup());

// A failed lookup says what it looked for, without printing the whole page's HTML after it: those dumps run to
// hundreds of lines per failure and bury the line that matters. To see the page while debugging, call
// `screen.debug()` in the test.
configure({
  getElementError: (message) => {
    const error = new Error(message ?? "");
    error.name = "TestingLibraryElementError";
    return error;
  },
});
