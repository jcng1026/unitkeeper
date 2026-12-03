import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import i18n from "../i18n.ts";
import { fakeApi, renderAt } from "../test-utils.tsx";

// PR 4 in the web app: asking to move or hand over, recording the outcome, the "unit no longer available" confirm
// and pop-up. The rules themselves are the server's (apps/api viewing-changes.int.test.ts).

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

const me = (role: "admin" | "agent", id: string, name: string) => () => ({
  status: 200,
  json: { user: { id, email: "x@example.com", displayName: name, role, language: "en" }, csrfToken: "c" },
});
const shell = { "GET /notifications/unread-count": () => ({ status: 200, json: { count: 0 } }) };
const person = (id: string, name: string, role: "admin" | "agent") => ({ id, name, role });
const viewing = (over: object = {}) => ({
  id: "v1",
  unitId: "unit1",
  unitNumber: "B-12-3",
  propertyName: "Residensi Aman",
  startsAt: "2099-03-20T06:00:00.000Z",
  durationMin: 30,
  status: "scheduled",
  assigned: person("tan", "Tan", "agent"),
  attending: person("tan", "Tan", "agent"),
  decisionReason: null,
  decidedAt: null,
  notes: null,
  createdBy: "tan",
  replacesId: null,
  changeKind: null,
  duplicatedFromId: null,
  unitUnavailable: false,
  needsReassignment: false,
  prospect: {
    name: "Mr Wong",
    phone: "012-888 1234",
    preferredMoveIn: null,
    budgetSen: null,
    occupants: null,
    notes: null,
  },
  ...over,
});
const units = { "GET /units": () => ({ status: 200, json: { units: [] } }) };

test("TC-VIEW-015.3 the assigned Agent asks to move an approved viewing: a request is sent and opened", async () => {
  const calls = fakeApi({
    ...shell,
    ...units,
    "GET /me": me("agent", "tan", "Tan"),
    "GET /viewings/v1": () => ({ status: 200, json: { viewing: viewing(), pendingChangeId: null } }),
    "PATCH /viewings/v1": () => ({
      status: 200,
      json: { viewing: viewing({ id: "v2", status: "requested", replacesId: "v1" }) },
    }),
    "GET /viewings/v2": () => ({
      status: 200,
      json: { viewing: viewing({ id: "v2", status: "requested", replacesId: "v1" }), pendingChangeId: null },
    }),
  });
  renderAt("/viewings/v1");
  fireEvent.click(await screen.findByRole("button", { name: "Ask to move" }));
  expect(screen.getByText(/An Admin approves the new time/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/^Start time/), { target: { value: "16:00" } });
  fireEvent.click(screen.getByRole("button", { name: "Send request" }));
  expect(
    await screen.findByText("Request sent. The viewing stays as it is until an Admin approves the change."),
  ).toBeTruthy();
  expect(calls.find((c) => c.route === "PATCH /viewings/v1")?.body).toMatchObject({ startTime: "16:00" });
  expect(screen.getByText("This request would replace an approved viewing.")).toBeTruthy();
});

test("TC-VIEW-015.4 while a change waits, the Agent can't ask again and sees where it is", async () => {
  fakeApi({
    ...shell,
    ...units,
    "GET /me": me("agent", "tan", "Tan"),
    "GET /viewings/v1": () => ({ status: 200, json: { viewing: viewing(), pendingChangeId: "v2" } }),
  });
  renderAt("/viewings/v1");
  expect(await screen.findByText("A change to this viewing is waiting for an Admin.")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Open the request" }).getAttribute("href")).toBe("/viewings/v2");
  expect(screen.queryByRole("button", { name: "Ask to move" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Ask to hand over" })).toBeNull();
});

test("TC-VIEW-006.4 an Admin hands over at once, choosing who attends from the active people", async () => {
  const calls = fakeApi({
    ...shell,
    ...units,
    "GET /me": me("admin", "wong", "Wong"),
    "GET /viewings/v1": () => ({ status: 200, json: { viewing: viewing(), pendingChangeId: null } }),
    "GET /viewings/people": () => ({
      status: 200,
      json: {
        people: [
          person("tan", "Tan", "agent"),
          person("lim", "Lim", "agent"),
          person("wong", "Wong", "admin"),
        ],
      },
    }),
    "POST /viewings/v1/handover": () => ({
      status: 200,
      json: { viewing: viewing({ attending: person("lim", "Lim", "agent") }) },
    }),
  });
  renderAt("/viewings/v1");
  fireEvent.click(await screen.findByRole("button", { name: "Hand over" }));
  const attending = await screen.findByLabelText(/Attending/);
  await waitFor(() => expect((attending as HTMLSelectElement).options.length).toBe(4)); // "—" and 3 people
  fireEvent.change(attending, { target: { value: "lim" } });
  fireEvent.click(screen.getAllByRole("button", { name: "Hand over" }).at(-1)!);
  await waitFor(() => expect(calls.some((c) => c.route === "POST /viewings/v1/handover")).toBe(true));
  expect(calls.find((c) => c.route === "POST /viewings/v1/handover")?.body).toEqual({
    attendingUserId: "lim",
  });
});

test("TC-VIEW-005.3 US-30 after it started, the attending person records the outcome; 'Converted' points the Admin at the unit", async () => {
  let status = "scheduled";
  const calls = fakeApi({
    ...shell,
    ...units,
    "GET /me": me("admin", "wong", "Wong"),
    "GET /viewings/v1": () => ({
      status: 200,
      json: { viewing: viewing({ startsAt: "2020-03-20T06:00:00.000Z", status }), pendingChangeId: null },
    }),
    "POST /viewings/v1/outcome": (body) => {
      status = (body as { status: string }).status;
      return { status: 200, json: { viewing: viewing({ status }) } };
    },
  });
  renderAt("/viewings/v1");
  const section = (await screen.findByRole("heading", { name: "How did it go?" })).closest("section")!;
  expect(
    within(section)
      .getAllByRole("button")
      .map((b) => b.textContent),
  ).toEqual(["Completed – interested", "Completed – not interested", "No-show", "Cancelled", "Converted"]);
  fireEvent.click(within(section).getByRole("button", { name: "Converted" }));
  await waitFor(() =>
    expect(calls.find((c) => c.route === "POST /viewings/v1/outcome")?.body).toEqual({ status: "converted" }),
  );
  expect((await screen.findByRole("link", { name: "Set the unit to Reserved" })).getAttribute("href")).toBe(
    "/units/unit1",
  );
});

test("TC-VIEW-005.4 before it starts there is no outcome; an Agent who doesn't attend never records one", async () => {
  fakeApi({
    ...shell,
    ...units,
    "GET /me": me("agent", "tan", "Tan"),
    "GET /viewings/v1": () => ({
      status: 200,
      json: {
        viewing: viewing({ startsAt: "2020-03-20T06:00:00.000Z", attending: person("lim", "Lim", "agent") }),
        pendingChangeId: null,
      },
    }),
  });
  renderAt("/viewings/v1");
  expect(await screen.findByText("Tan (Agent) — Assigned")).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "How did it go?" })).toBeNull();
});

test("TC-VIEW-017.2 an Admin changing a unit away from available sees its viewings to come, then confirms", async () => {
  let tries = 0;
  const unit = {
    id: "unit1",
    propertyId: "p1",
    propertyName: "Residensi Aman",
    unitNumber: "B-12-3",
    status: "vacant",
    statusOptions: ["reserved", "unavailable"],
    floor: null,
    type: null,
    bedrooms: null,
    bathrooms: null,
    builtUpSqft: null,
    furnishing: null,
    askingRentSen: null,
    notes: null,
    statusChangedAt: "2027-01-01T00:00:00Z",
  };
  const calls = fakeApi({
    ...shell,
    "GET /me": me("admin", "wong", "Wong"),
    "GET /units/unit1": () => ({ status: 200, json: { unit } }),
    "GET /units/unit1/status-history": () => ({ status: 200, json: { history: [] } }),
    "POST /units/unit1/status": () =>
      ++tries === 1
        ? {
            status: 409,
            json: {
              error: {
                code: "UNIT_HAS_UPCOMING_VIEWINGS",
                details: {
                  viewings: [
                    { id: "v1", startsAt: "2099-03-20T06:00:00.000Z", status: "scheduled", attending: "Tan" },
                  ],
                },
              },
            },
          }
        : { status: 200, json: { unit: { ...unit, status: "reserved" } } },
  });
  renderAt("/units/unit1");
  fireEvent.change(await screen.findByLabelText("New status"), { target: { value: "reserved" } });
  fireEvent.click(screen.getByRole("button", { name: "Save status" }));
  const alert = (await screen.findByText(/This unit has 1 viewing to come/)).closest<HTMLElement>(
    "[role=alert]",
  )!;
  expect(alert.textContent).toContain("14:00 · Tan · Approved");
  fireEvent.click(within(alert).getByRole("button", { name: "Change status anyway" }));
  await waitFor(() => expect(tries).toBe(2));
  expect(calls.filter((c) => c.route === "POST /units/unit1/status")[1]?.body).toMatchObject({
    status: "reserved",
    confirmViewings: true,
  });
});

test("TC-VIEW-017.3 an Agent sees the 'no longer available' pop-up until they acknowledge it", async () => {
  const calls = fakeApi({
    ...shell,
    "GET /me": me("agent", "tan", "Tan"),
    "GET /home": () => ({
      status: 200,
      json: { role: "agent", today: "2099-03-16", viewings: [], available: { vacant: 0, noticeGiven: 0 } },
    }),
    "GET /notifications?unread=true": () => ({
      status: 200,
      json: {
        notifications: [
          {
            id: "n1",
            kind: "viewing_unit_unavailable",
            subjectId: "v1",
            forDate: "2099-03-16",
            params: {
              unitNumber: "B-12-3",
              propertyName: "Residensi Aman",
              startsAt: "2099-03-20T06:00:00.000Z",
              durationMin: 30,
            },
            link: "/viewings/v1",
            createdAt: "2099-03-16T01:00:00Z",
            readAt: null,
          },
        ],
        more: false,
      },
    }),
    "POST /notifications/n1/read": () => ({ status: 200, json: { notification: {} } }),
  });
  renderAt("/");
  const dialog = await screen.findByRole("alertdialog", { name: "A unit is no longer available" });
  expect(
    within(dialog)
      .getByRole("link", { name: /B-12-3, Residensi Aman/ })
      .getAttribute("href"),
  ).toBe("/viewings/v1");
  fireEvent.click(within(dialog).getByRole("button", { name: "Understood" }));
  await waitFor(() => expect(calls.some((c) => c.route === "POST /notifications/n1/read")).toBe(true));
});

test("TC-AUTH-011.2 Home lists viewings to reassign for an Admin", async () => {
  fakeApi({
    ...shell,
    "GET /me": me("admin", "wong", "Wong"),
    "GET /home": () => ({
      status: 200,
      json: {
        role: "admin",
        today: "2099-03-16",
        viewingRequests: [],
        viewingsToday: [],
        viewingsToReassign: [viewing({ needsReassignment: true })],
        rent: { total: 0, items: [] },
        ended: { total: 0, items: [] },
        units: { occupied: 0, vacant: 0, notice_given: 0, reserved: 0, unavailable: 0 },
        deliveryProblems: 0,
      },
    }),
  });
  renderAt("/");
  const section = (await screen.findByRole("heading", { name: "Viewing to reassign (1)" })).closest(
    "section",
  )!;
  expect(within(section).getByRole("link").getAttribute("href")).toBe("/viewings/v1");
  expect(screen.getByText(/1 thing needs you/)).toBeTruthy();
});

test("TC-VIEW-015.5 the app's own reasons read as words: a replaced viewing, a deactivated Agent's request", async () => {
  fakeApi({
    ...shell,
    ...units,
    "GET /me": me("admin", "wong", "Wong"),
    "GET /viewings/v1": () => ({
      status: 200,
      json: { viewing: viewing({ status: "cancelled", decisionReason: "replaced" }), pendingChangeId: null },
    }),
  });
  renderAt("/viewings/v1");
  expect(await screen.findByText("Replaced by the approved change")).toBeTruthy();
  expect(screen.queryByText("replaced")).toBeNull();
});

test("TC-AUTH-011.3 reassigning a deactivated Agent's viewing starts with nobody chosen and sends both people", async () => {
  const calls = fakeApi({
    ...shell,
    ...units,
    "GET /me": me("admin", "wong", "Wong"),
    "GET /viewings/v1": () => ({
      status: 200,
      json: {
        viewing: viewing({
          needsReassignment: true,
          assigned: person("kim", "Kim", "agent"),
          attending: person("kim", "Kim", "agent"),
        }),
        pendingChangeId: null,
      },
    }),
    "GET /viewings/people": () => ({
      status: 200,
      json: { people: [person("lim", "Lim", "agent"), person("wong", "Wong", "admin")] },
    }),
    "POST /viewings/v1/handover": () => ({ status: 200, json: { viewing: viewing() } }),
  });
  renderAt("/viewings/v1");
  expect(await screen.findByText(/Someone on this viewing was deactivated/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Hand over" }));
  const assigned = (await screen.findByLabelText(/Assigned/)) as HTMLSelectElement;
  const attending = screen.getByLabelText(/Attending/) as HTMLSelectElement;
  expect([assigned.value, attending.value]).toEqual(["", ""]);
  const submit = screen.getAllByRole("button", { name: "Hand over" }).at(-1)! as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  await waitFor(() => expect(assigned.options.length).toBe(3));
  fireEvent.change(assigned, { target: { value: "lim" } });
  fireEvent.change(attending, { target: { value: "lim" } });
  fireEvent.click(submit);
  await waitFor(() =>
    expect(calls.find((c) => c.route === "POST /viewings/v1/handover")?.body).toEqual({
      attendingUserId: "lim",
      assignedUserId: "lim",
    }),
  );
});

test("TC-VIEW-006.5 CR-006 an Agent asks for a handover with a note; no list of people is shown or fetched", async () => {
  const calls = fakeApi({
    ...shell,
    ...units,
    "GET /me": me("agent", "tan", "Tan"),
    "GET /viewings/v1": () => ({ status: 200, json: { viewing: viewing(), pendingChangeId: null } }),
    "POST /viewings/v1/handover": () => ({
      status: 200,
      json: { viewing: viewing({ id: "v2", status: "requested", replacesId: "v1", changeKind: "handover" }) },
    }),
    "GET /viewings/v2": () => ({
      status: 200,
      json: {
        viewing: viewing({ id: "v2", status: "requested", replacesId: "v1", changeKind: "handover" }),
        pendingChangeId: null,
      },
    }),
  });
  renderAt("/viewings/v1");
  fireEvent.click(await screen.findByRole("button", { name: "Ask to hand over" }));
  expect(screen.getByText(/An Admin chooses who attends instead/)).toBeTruthy();
  expect(screen.queryByLabelText(/Attending/)).toBeNull();
  fireEvent.change(screen.getByLabelText(/^Note for the Admin/), { target: { value: "Family matter" } });
  fireEvent.click(screen.getByRole("button", { name: "Send request" }));
  await waitFor(() =>
    expect(calls.find((c) => c.route === "POST /viewings/v1/handover")?.body).toEqual({
      note: "Family matter",
    }),
  );
  expect(calls.some((c) => c.route === "GET /viewings/people")).toBe(false);
});

test("TC-VIEW-006.6 an Admin approves a handover request by choosing who attends", async () => {
  const calls = fakeApi({
    ...shell,
    ...units,
    "GET /me": me("admin", "wong", "Wong"),
    "GET /viewings/v2": () => ({
      status: 200,
      json: {
        viewing: viewing({ id: "v2", status: "requested", replacesId: "v1", changeKind: "handover" }),
        pendingChangeId: null,
      },
    }),
    "GET /viewings/people": () => ({ status: 200, json: { people: [person("lim", "Lim", "agent")] } }),
    "POST /viewings/v2/approve": () => ({
      status: 200,
      json: { viewing: viewing({ id: "v2" }), declined: 0 },
    }),
  });
  renderAt("/viewings/v2");
  fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
  expect(screen.getByText("Choose who attends instead, then approve.")).toBeTruthy();
  const attending = (await screen.findByLabelText(/Attending/)) as HTMLSelectElement;
  await waitFor(() => expect(attending.options.length).toBe(2));
  const approve = screen.getAllByRole("button", { name: "Approve" }).at(-1)! as HTMLButtonElement;
  expect(approve.disabled).toBe(true);
  fireEvent.change(attending, { target: { value: "lim" } });
  fireEvent.click(approve);
  await waitFor(() =>
    expect(calls.find((c) => c.route === "POST /viewings/v2/approve")?.body).toEqual({
      attendingUserId: "lim",
    }),
  );
});

test("TC-VIEW-017.6 once the unit is no longer available, the Agent can't ask to move or hand over", async () => {
  fakeApi({
    ...shell,
    ...units,
    "GET /me": me("agent", "tan", "Tan"),
    "GET /viewings/v1": () => ({
      status: 200,
      json: { viewing: viewing({ unitUnavailable: true }), pendingChangeId: null },
    }),
  });
  renderAt("/viewings/v1");
  expect(await screen.findByText(/This unit is no longer available/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Ask to move" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Ask to hand over" })).toBeNull();
});

test("TC-VIEW-006.8 approving a handover to someone already attending then: the warning, then 'Save anyway' resends with confirm", async () => {
  let tries = 0;
  const calls = fakeApi({
    ...shell,
    ...units,
    "GET /me": me("admin", "wong", "Wong"),
    "GET /viewings/v2": () => ({
      status: 200,
      json: {
        viewing: viewing({ id: "v2", status: "requested", replacesId: "v1", changeKind: "handover" }),
        pendingChangeId: null,
      },
    }),
    "GET /viewings/people": () => ({ status: 200, json: { people: [person("lim", "Lim", "agent")] } }),
    "POST /viewings/v2/approve": () =>
      ++tries === 1
        ? {
            status: 422,
            json: {
              error: {
                code: "VIEWING_WARNINGS",
                details: {
                  warnings: [
                    { code: "ATTENDING_OVERLAP", startsAt: "2099-03-20T06:15:00.000Z", durationMin: 30 },
                  ],
                },
              },
            },
          }
        : { status: 200, json: { viewing: viewing({ id: "v2" }), declined: 0 } },
  });
  renderAt("/viewings/v2");
  fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
  const attending = (await screen.findByLabelText(/Attending/)) as HTMLSelectElement;
  await waitFor(() => expect(attending.options.length).toBe(2));
  fireEvent.change(attending, { target: { value: "lim" } });
  fireEvent.click(screen.getAllByRole("button", { name: "Approve" }).at(-1)!);
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("The person attending already has a viewing");
  fireEvent.click(within(alert).getByRole("button", { name: "Save anyway" }));
  await waitFor(() => expect(tries).toBe(2));
  expect(calls.filter((c) => c.route === "POST /viewings/v2/approve")[1]?.body).toEqual({
    attendingUserId: "lim",
    confirm: true,
  });
});
