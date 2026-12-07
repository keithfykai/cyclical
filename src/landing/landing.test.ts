// Smoke test for the landing page markup: the sections, the anchors and the links into the app.
import { expect, test } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Landing } from "./Landing.tsx";

const html = renderToStaticMarkup(createElement(Landing));

test("renders every section with its anchor", () => {
  for (const id of ["top", "dashboard", "features", "coach", "how"]) expect(html).toContain(`id="${id}"`);
  for (const href of ["#top", "#features", "#coach", "#how"]) expect(html).toContain(`href="${href}"`);
});

test("links into the app and has a theme toggle", () => {
  expect(html.match(/href="app\.html"/g)?.length).toBe(4);
  expect(html).toContain("data-theme-toggle");
  expect(html).toContain("Train smarter around the island.");
});
