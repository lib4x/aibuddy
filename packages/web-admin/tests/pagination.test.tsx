import assert from "node:assert/strict";
import { test } from "node:test";
import * as React from "react";
import { createElement } from "react";
import { createTable, getCoreRowModel } from "@tanstack/react-table";
import { createInstance } from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider } from "react-i18next";

import { Pagination } from "../../app/src/components/pagination";
import { DataTablePagination } from "../../app/src/components/table/data-table-pagination";
import en from "../../app/src/i18n/locales/en/common.json";
import zh from "../../app/src/i18n/locales/zh/common.json";

// The node runner uses classic JSX for imported workspace files; Vite supplies the automatic runtime.
Object.assign(globalThis, { React });

async function renderPagination(total: number, page: number, lng = "en", disabled = false) {
  const i18n = createInstance();
  await i18n.init({
    lng,
    resources: { en: { common: en }, zh: { common: zh } },
    defaultNS: "common",
    interpolation: { escapeValue: false },
  });
  return renderToStaticMarkup(
    createElement(
      I18nextProvider,
      { i18n },
      createElement(Pagination, {
        total,
        page,
        pageSize: 20,
        disabled,
        onPageChange: () => {},
        onPageSizeChange: () => {},
      }),
    ),
  );
}
test("shared pagination shows full server range beyond 100 in both languages", async () => {
  assert.match(await renderPagination(125, 6), /101–120 of 125/);
  assert.match(await renderPagination(125, 6, "zh"), /101–120 \/ 共 125 条/);
});
test("empty and single-page results retain page size and omit navigation", async () => {
  const empty = await renderPagination(0, 1);
  assert.match(empty, /0–0 of 0/);
  assert.match(empty, /Rows per page/);
  assert.doesNotMatch(empty, /Next page/);
  assert.doesNotMatch(await renderPagination(9, 1), /Next page/);
});
test("current page is accessible and page bounds disable previous/next", async () => {
  const first = await renderPagination(125, 1);
  assert.match(first, /aria-current="page"/);
  assert.match(first, /disabled="" aria-label="Previous page"/);
  assert.match(await renderPagination(125, 7), /disabled="" aria-label="Next page"/);
});
test("table adapter uses server total, converts page indices and resets page size", () => {
  const changes: unknown[] = [];
  const table = createTable({
    data: [{ id: 101 }],
    columns: [{ accessorKey: "id" }],
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true,
    rowCount: 125,
    state: { pagination: { pageIndex: 5, pageSize: 20 } },
    onStateChange: () => {},
    renderFallbackValue: null,
    onPaginationChange: (updater) =>
      changes.push(typeof updater === "function" ? updater({ pageIndex: 5, pageSize: 20 }) : updater),
  });
  const view = DataTablePagination({ table });
  assert.equal(view.props.total, 125);
  assert.equal(view.props.page, 6);
  view.props.onPageChange(7);
  view.props.onPageSizeChange(50);
  assert.deepEqual(changes, [
    { pageIndex: 6, pageSize: 20 },
    { pageIndex: 0, pageSize: 50 },
  ]);
});
