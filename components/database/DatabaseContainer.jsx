"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowUpDown,
  Columns3,
  Download,
  ExternalLink,
  Filter,
  Layers,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { useContextMenu } from "@/components/contextMenu/ContextMenuProvider.jsx";
import { DatabaseSkeleton } from "@/components/common/Skeleton.jsx";
import { getLocalDb } from "@/lib/local/db.js";
import {
  createLocalPage,
  resolvePostDeleteRoute,
  updateLocalPageMeta,
} from "@/lib/local/actions.js";
import { syncEngine } from "@/lib/local/syncEngine.js";
import {
  convertPropertyValue,
  DATABASE_PROPERTY_TYPES,
  evaluateFilterGroup,
  isLossyPropertyConversion,
  isNumericRollupAgg,
  resolveRecordValues,
  ROLLUP_AGGREGATIONS,
  searchDatabaseRecords,
  sortResolvedRows,
} from "@/lib/database/engine.js";
import {
  BoardView,
  CalendarView,
  GalleryView,
  ListView,
  TableView,
  TimelineView,
} from "@/components/database/DatabaseViews.jsx";
import FormulaEditorModal from "@/components/database/FormulaEditorModal.jsx";
import RecordSidePeek from "@/components/database/RecordSidePeek.jsx";
import { exportDatabaseToCsv } from "@/lib/importExport/exporters.js";

const VIEW_TYPES = ["table", "board", "gallery", "list", "calendar", "timeline"];

export default function DatabaseContainer({ databaseId, isInline = false }) {
  const router = useRouter();
  const { user, t, closeAllPopups } = useApp();
  const { openContextMenu } = useContextMenu();
  const [database, setDatabase] = useState(null);
  const redirectingRef = useRef(false);
  const [properties, setProperties] = useState([]);
  const [views, setViews] = useState([]);
  const [records, setRecords] = useState([]);
  const [allPages, setAllPages] = useState([]);
  const [allDatabases, setAllDatabases] = useState([]);
  const [allProperties, setAllProperties] = useState([]);
  const [allRelations, setAllRelations] = useState([]);
  const [activeViewId, setActiveViewId] = useState(null);
  const [dbSearch, setDbSearch] = useState("");
  const [openPanel, setOpenPanel] = useState(null); // 'filter' | 'sort' | 'group' | 'props' | null
  const [formulaProp, setFormulaProp] = useState(null);
  const [peekRecordId, setPeekRecordId] = useState(null);
  const [dragPropIdx, setDragPropIdx] = useState(null);

  const loadData = useCallback(async () => {
    const uid = user?.id;
    if (!uid || !databaseId) return;
    const db = getLocalDb();
    if (!db) return;

    let [dbRec, props, vws, pages, dbs, allProps, rels] = await Promise.all([
      db.databases.get(databaseId),
      db.databaseProperties.where("databaseId").equals(databaseId).sortBy("order"),
      db.databaseViews.where("databaseId").equals(databaseId).sortBy("order"),
      db.pages.where("userId").equals(uid).toArray(),
      db.databases.where("userId").equals(uid).toArray(),
      db.databaseProperties.where("userId").equals(uid).toArray(),
      db.databaseRelations.where("userId").equals(uid).toArray(),
    ]);

    if (!dbRec && (typeof navigator === "undefined" || navigator.onLine !== false)) {
      try {
        const res = await fetch(`/api/databases/${encodeURIComponent(databaseId)}`);
        if (res.ok) {
          const data = await res.json();
          if (data.database) {
            dbRec = { ...data.database, userId: uid };
            await db.databases.put(dbRec);
            if (Array.isArray(data.database.properties)) {
              props = data.database.properties.map((p) => ({ ...p, userId: uid }));
              await db.databaseProperties.bulkPut(props);
            }
            if (Array.isArray(data.database.views)) {
              vws = data.database.views.map((v) => ({ ...v, userId: uid }));
              await db.databaseViews.bulkPut(vws);
            }
            if (Array.isArray(data.database.records)) {
              for (const r of data.database.records) {
                await db.pages.put({ ...r, userId: uid });
              }
              pages = await db.pages.where("userId").equals(uid).toArray();
            }
          }
        }
      } catch {
        // offline
      }
    }

    if (!isInline && dbRec?.deletedAt) {
      setDatabase(null);
      closeAllPopups();
      if (!redirectingRef.current) {
        redirectingRef.current = true;
        const nextRoute = await resolvePostDeleteRoute(uid);
        router.replace(nextRoute);
      }
      return;
    }

    redirectingRef.current = false;
    setDatabase(dbRec && !dbRec.deletedAt ? dbRec : null);
    setProperties(props);
    setViews(vws);
    setAllPages(pages);
    setAllDatabases(dbs.filter((d) => !d.deletedAt));
    setAllProperties(allProps);
    setAllRelations(rels);
    setRecords(
      pages
        .filter((p) => p.databaseId === databaseId && !p.deletedAt)
        .sort((a, b) => (a.sortKey || "").localeCompare(b.sortKey || "")),
    );
    if (vws.length > 0) {
      setActiveViewId((prev) => (prev && vws.some((v) => v.id === prev) ? prev : vws[0].id));
    }
  }, [closeAllPopups, databaseId, isInline, router, user]);

  useEffect(() => {
    const tId = setTimeout(() => {
      void loadData();
    }, 0);
    const onDataChanged = () => {
      void loadData();
    };
    const onOpenProps = (e) => {
      if (e.detail?.databaseId === databaseId) {
        setOpenPanel("props");
      }
    };
    if (
      !isInline &&
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("panel") === "props"
    ) {
      setTimeout(() => setOpenPanel("props"), 0);
    }
    window.addEventListener("nosha:data-changed", onDataChanged);
    window.addEventListener("nosha:open-db-props", onOpenProps);
    return () => {
      clearTimeout(tId);
      window.removeEventListener("nosha:data-changed", onDataChanged);
      window.removeEventListener("nosha:open-db-props", onOpenProps);
    };
  }, [databaseId, isInline, loadData]);

  const activeView = useMemo(
    () => views.find((v) => v.id === activeViewId) || views[0] || null,
    [activeViewId, views],
  );

  const propMap = useMemo(
    () => new Map(properties.map((p) => [p.id, p])),
    [properties],
  );

  const allPagesById = useMemo(
    () => new Map(allPages.map((p) => [p.id, p])),
    [allPages],
  );
  const allPropsById = useMemo(
    () => new Map(allProperties.map((p) => [p.id, p])),
    [allProperties],
  );

  const resolvedRows = useMemo(() => {
    return records.map((record) => ({
      record,
      resolved: resolveRecordValues({
        record,
        properties,
        allPagesById,
        allRelations,
        allPropertiesById: allPropsById,
        currentUser: user,
      }),
    }));
  }, [allPagesById, allPropsById, allRelations, properties, records, user]);

  const displayedRows = useMemo(() => {
    const cfg = activeView?.config || {};
    let list = resolvedRows;
    if (cfg.filters) {
      list = list.filter((r) => evaluateFilterGroup(r.resolved, cfg.filters, propMap));
    }
    if (dbSearch.trim()) {
      list = searchDatabaseRecords(list, properties, dbSearch);
    }
    if (cfg.sorts?.length) {
      list = sortResolvedRows(list, cfg.sorts, propMap);
    }
    return list;
  }, [activeView?.config, dbSearch, propMap, properties, resolvedRows]);

  const visibleProps = useMemo(() => {
    const ids = activeView?.config?.visiblePropertyIds;
    if (!Array.isArray(ids) || ids.length === 0) return properties;
    const set = new Set(ids);
    const list = properties.filter((p) => p.type === "title" || set.has(p.id));
    return list.length ? list : properties;
  }, [activeView?.config?.visiblePropertyIds, properties]);

  async function saveViewConfig(patch) {
    if (!activeView || !user?.id) return;
    const db = getLocalDb();
    const updated = {
      ...activeView,
      config: { ...(activeView.config || {}), ...patch },
    };
    setViews((prev) => prev.map((v) => (v.id === updated.id ? updated : v)));
    if (db) await db.databaseViews.put(updated);
    await syncEngine.enqueueOp(user.id, {
      entityType: "database_view",
      entityId: updated.id,
      opType: "upsert_view",
      payload: updated,
    });
  }

  async function addView(type) {
    if (!user?.id || !database) return;
    const db = getLocalDb();
    const newView = {
      id: crypto.randomUUID(),
      databaseId,
      userId: user.id,
      name: t.database.views[type] || type,
      type,
      config: {
        filters: { operator: "and", rules: [] },
        sorts: [],
        groupBy: null,
        visiblePropertyIds: properties.map((p) => p.id),
        cardPreview: "cover",
        timelineScale: "week",
        calculations: {},
      },
      order: views.length,
    };
    setViews((prev) => [...prev, newView]);
    setActiveViewId(newView.id);
    if (db) await db.databaseViews.put(newView);
    await syncEngine.enqueueOp(user.id, {
      entityType: "database_view",
      entityId: newView.id,
      opType: "upsert_view",
      payload: newView,
    });
  }

  async function addRecord() {
    if (!user?.id || !database) return;
    const res = await createLocalPage({
      userId: user.id,
      databaseId,
      title: "",
      propertiesJson: {},
    });
    if (res?.page) {
      await loadData();
      setPeekRecordId(res.page.id);
    }
  }

  async function handleUpdateTitle(recordId, title) {
    setRecords((prev) =>
      prev.map((r) => (r.id === recordId ? { ...r, title } : r)),
    );
    await updateLocalPageMeta(user.id, recordId, { title }, { recordUndo: true });
  }

  async function handleUpdateProp(recordId, propId, val) {
    const rec = records.find((r) => r.id === recordId);
    if (!rec) return;
    const nextProps = { ...(rec.propertiesJson || {}), [propId]: val };
    setRecords((prev) =>
      prev.map((r) => (r.id === recordId ? { ...r, propertiesJson: nextProps } : r)),
    );
    await updateLocalPageMeta(
      user.id,
      recordId,
      { propertiesJson: nextProps },
      { recordUndo: true },
    );
  }

  async function handleUpdateRelations(sourcePageId, prop, targetIds) {
    if (!user?.id) return;
    const db = getLocalDb();
    const nextRels = allRelations.filter(
      (r) => !(r.relationPropertyId === prop.id && r.sourcePageId === sourcePageId),
    );
    for (let i = 0; i < targetIds.length; i++) {
      nextRels.push({
        id: `${prop.id}:${sourcePageId}:${targetIds[i]}`,
        userId: user.id,
        relationPropertyId: prop.id,
        sourcePageId,
        targetPageId: targetIds[i],
        order: i,
      });
    }

    // Two-way relation sync when configured
    const pairedPropId = prop.config?.pairedPropertyId;
    if (pairedPropId) {
      for (const tid of targetIds) {
        if (!nextRels.some((r) => r.relationPropertyId === pairedPropId && r.sourcePageId === tid && r.targetPageId === sourcePageId)) {
          nextRels.push({
            id: `${pairedPropId}:${tid}:${sourcePageId}`,
            userId: user.id,
            relationPropertyId: pairedPropId,
            sourcePageId: tid,
            targetPageId: sourcePageId,
            order: 0,
          });
        }
      }
    }

    setAllRelations(nextRels);
    if (db) {
      await db.databaseRelations.where("userId").equals(user.id).delete();
      if (nextRels.length) await db.databaseRelations.bulkPut(nextRels);
    }

    await syncEngine.enqueueOp(user.id, {
      entityType: "database_relation",
      entityId: `${prop.id}:${sourcePageId}`,
      opType: "set_relations",
      payload: {
        relationPropertyId: prop.id,
        sourcePageId,
        targetPageIds: targetIds,
      },
    });
  }

  async function handleRunButtonAction(record, prop) {
    const action = prop.config?.action || "create_record";
    if (action === "update_prop" && prop.config?.targetPropId) {
      await handleUpdateProp(record.id, prop.config.targetPropId, prop.config.targetValue);
    } else if (action === "open_page") {
      setPeekRecordId(record.id);
    } else {
      await addRecord();
    }
  }

  async function addProperty(type = "text") {
    if (!user?.id) return;
    const db = getLocalDb();
    const newProp = {
      id: crypto.randomUUID(),
      databaseId,
      userId: user.id,
      name: t.database.propTypes[type] || type,
      type,
      config:
        type === "select"
          ? { options: [{ id: "opt1", name: "Option 1", color: "blue" }] }
          : type === "status"
            ? {
                options: [
                  { id: "todo", name: t.database.statusGroups.todo, group: "todo", color: "gray" },
                  { id: "in_progress", name: t.database.statusGroups.in_progress, group: "in_progress", color: "blue" },
                  { id: "complete", name: t.database.statusGroups.complete, group: "complete", color: "green" },
                ],
              }
            : type === "relation"
              ? { targetDatabaseId: databaseId, limit: "unlimited", twoWay: false }
              : type === "rollup"
                ? { relationPropertyId: "", targetPropertyId: "", aggregation: "count_all" }
                : type === "formula"
                  ? { expression: "" }
                  : {},
      order: properties.length,
    };

    const nextProps = [...properties, newProp];
    setProperties(nextProps);
    if (db) await db.databaseProperties.put(newProp);
    await syncEngine.enqueueOp(user.id, {
      entityType: "database_property",
      entityId: newProp.id,
      opType: "upsert_property",
      payload: newProp,
    });
    if (activeView) {
      await saveViewConfig({
        visiblePropertyIds: [
          ...(activeView.config?.visiblePropertyIds || []),
          newProp.id,
        ],
      });
    }
  }

  async function updatePropertyDef(prop, patch) {
    if (!user?.id) return;
    const db = getLocalDb();
    let updated = { ...prop, ...patch };

    if (patch.type && patch.type !== prop.type) {
      if (isLossyPropertyConversion(prop.type, patch.type)) {
        if (!window.confirm(t.database.typeChangeWarn)) return;
      }
      for (const rec of records) {
        const prevVal = rec.propertiesJson?.[prop.id];
        const nextVal = convertPropertyValue(prevVal, prop.type, patch.type);
        await handleUpdateProp(rec.id, prop.id, nextVal);
      }
    }

    // Support two-way relation creation on target database
    if (
      updated.type === "relation" &&
      updated.config?.twoWay &&
      !updated.config?.pairedPropertyId &&
      updated.config?.targetDatabaseId
    ) {
      const mirrorId = crypto.randomUUID();
      const mirrorProp = {
        id: mirrorId,
        databaseId: updated.config.targetDatabaseId,
        userId: user.id,
        name: `← ${database?.title || "Database"}`,
        type: "relation",
        config: {
          targetDatabaseId: databaseId,
          limit: "unlimited",
          twoWay: true,
          pairedPropertyId: updated.id,
        },
        order: 99,
      };
      updated = {
        ...updated,
        config: { ...updated.config, pairedPropertyId: mirrorId },
      };
      if (db) await db.databaseProperties.put(mirrorProp);
      await syncEngine.enqueueOp(user.id, {
        entityType: "database_property",
        entityId: mirrorProp.id,
        opType: "upsert_property",
        payload: mirrorProp,
      });
    }

    setProperties((prev) => prev.map((p) => (p.id === prop.id ? updated : p)));
    if (db) await db.databaseProperties.put(updated);
    await syncEngine.enqueueOp(user.id, {
      entityType: "database_property",
      entityId: updated.id,
      opType: "upsert_property",
      payload: updated,
    });
  }

  async function reorderProperties(fromIdx, toIdx) {
    if (fromIdx === toIdx || !user?.id) return;
    const db = getLocalDb();
    const list = [...properties];
    const [moved] = list.splice(fromIdx, 1);
    list.splice(toIdx, 0, moved);
    const reordered = list.map((p, idx) => ({ ...p, order: idx }));
    setProperties(reordered);
    if (db) await db.databaseProperties.bulkPut(reordered);
    for (const p of reordered) {
      await syncEngine.enqueueOp(user.id, {
        entityType: "database_property",
        entityId: p.id,
        opType: "upsert_property",
        payload: p,
      });
    }
  }

  if (!database) {
    return <DatabaseSkeleton isInline={isInline} />;
  }

  return (
    <div className="space-y-3">
      {/* Header */}
      <div
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          openContextMenu({
            x: e.clientX,
            y: e.clientY,
            type: "database",
            data: database,
            callbacks: {
              onEditProperties: () => setOpenPanel("props"),
            },
          });
        }}
        className="flex flex-wrap items-center justify-between gap-2"
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xl">{database.icon?.value || "🗂️"}</span>
          <input
            type="text"
            value={database.title || ""}
            onChange={async (e) => {
              const nextTitle = e.target.value;
              const nextDb = { ...database, title: nextTitle };
              setDatabase(nextDb);
              const db = getLocalDb();
              if (db) await db.databases.put(nextDb);
              await syncEngine.enqueueOp(user.id, {
                entityType: "database",
                entityId: databaseId,
                opType: "upsert_database",
                payload: nextDb,
              });
            }}
            placeholder={t.database.untitled}
            className="text-lg sm:text-xl font-bold bg-transparent outline-none min-w-0"
          />
          {isInline && (
            <Link
              href={`/database/${databaseId}`}
              className="p-1.5 rounded-lg hover:bg-[var(--surface-hover)] text-[var(--text-muted)]"
              title={t.database.openFullPage}
            >
              <ExternalLink className="h-4 w-4" />
            </Link>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {/* Database Search (Titles & Properties ONLY!) */}
          <div className="flex items-center gap-1.5 rounded-[5px] px-2 py-1 text-xs hover:bg-[var(--surface-hover)] focus-within:bg-[var(--surface)] focus-within:ring-1 focus-within:ring-[var(--border-strong)]">
            <Search className="h-3.5 w-3.5 text-[var(--text-muted)]" />
            <input
              type="text"
              value={dbSearch}
              onChange={(e) => setDbSearch(e.target.value)}
              placeholder={t.database.searchPlaceholder}
              className="w-28 sm:w-40 bg-transparent outline-none placeholder:text-[var(--text-subtle)]"
            />
          </div>

          <button
            type="button"
            onClick={() => setOpenPanel((p) => (p === "filter" ? null : "filter"))}
            className={`inline-flex items-center gap-1 rounded-[5px] px-2 py-1 text-xs cursor-pointer h-[28px] transition-colors ${
              openPanel === "filter" ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium" : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
            }`}
          >
            <Filter className="h-3.5 w-3.5" />
            <span>{t.database.filter}</span>
          </button>

          <button
            type="button"
            onClick={() => setOpenPanel((p) => (p === "sort" ? null : "sort"))}
            className={`inline-flex items-center gap-1 rounded-[5px] px-2 py-1 text-xs cursor-pointer h-[28px] transition-colors ${
              openPanel === "sort" ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium" : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
            }`}
          >
            <ArrowUpDown className="h-3.5 w-3.5" />
            <span>{t.database.sort}</span>
          </button>

          <button
            type="button"
            onClick={() => setOpenPanel((p) => (p === "group" ? null : "group"))}
            className={`inline-flex items-center gap-1 rounded-[5px] px-2 py-1 text-xs cursor-pointer h-[28px] transition-colors ${
              openPanel === "group" ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium" : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span>{t.database.group}</span>
          </button>

          <button
            type="button"
            onClick={() => setOpenPanel((p) => (p === "props" ? null : "props"))}
            className={`inline-flex items-center gap-1 rounded-[5px] px-2 py-1 text-xs cursor-pointer h-[28px] transition-colors ${
              openPanel === "props" ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium" : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
            }`}
          >
            <Columns3 className="h-3.5 w-3.5" />
            <span>{t.database.properties}</span>
          </button>

          <button
            type="button"
            onClick={() => exportDatabaseToCsv(database, properties, displayedRows)}
            className="inline-flex items-center gap-1 rounded-[5px] px-2 py-1 text-xs text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] cursor-pointer h-[28px]"
            title="CSV"
          >
            <Download className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={addRecord}
            className="inline-flex items-center gap-1 rounded-[5px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] px-2.5 py-1 text-xs font-medium text-white cursor-pointer h-[28px]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t.database.newRecord}</span>
          </button>
        </div>
      </div>

      {/* Views Tabs */}
      <div className="flex flex-wrap items-center gap-1 border-b border-[var(--border)] text-xs">
        {views.map((v) => (
          <button
            key={v.id}
            type="button"
            onClick={() => setActiveViewId(v.id)}
            className={`px-2.5 py-1.5 cursor-pointer transition-colors border-b-2 -mb-px ${
              activeView?.id === v.id
                ? "border-[var(--text)] font-medium text-[var(--text)]"
                : "border-transparent text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] rounded-t-[5px]"
            }`}
          >
            {v.name}
          </button>
        ))}

        <select
          aria-label={t.database.newView}
          value=""
          onChange={(e) => {
            if (e.target.value) addView(e.target.value);
          }}
          className="rounded-[5px] bg-transparent px-2 py-1 text-xs text-[var(--text-subtle)] hover:text-[var(--text)] cursor-pointer outline-none"
        >
          <option value="">+ {t.database.newView}</option>
          {VIEW_TYPES.map((vt) => (
            <option key={vt} value={vt}>
              {t.database.views[vt] || vt}
            </option>
          ))}
        </select>
      </div>

      {/* Config Panels: Filter / Sort / Group / Properties */}
      {openPanel === "filter" && activeView && (
        <FilterBuilderPanel
          properties={properties}
          filters={activeView.config?.filters || { operator: "and", rules: [] }}
          onChange={(filters) => saveViewConfig({ filters })}
          t={t}
        />
      )}

      {openPanel === "sort" && activeView && (
        <div className="rounded-[8px] bg-[var(--surface)] shadow-[var(--shadow-popover)] p-3 space-y-2 text-xs">
          {(activeView.config?.sorts || []).map((s, idx) => (
            <div key={idx} className="flex items-center gap-2">
              <select
                value={s.propertyId}
                onChange={(e) => {
                  const next = [...(activeView.config?.sorts || [])];
                  next[idx] = { ...s, propertyId: e.target.value };
                  saveViewConfig({ sorts: next });
                }}
                className="rounded border border-[var(--border)] bg-[var(--bg)] px-2 py-1"
              >
                {properties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <select
                value={s.direction}
                onChange={(e) => {
                  const next = [...(activeView.config?.sorts || [])];
                  next[idx] = { ...s, direction: e.target.value };
                  saveViewConfig({ sorts: next });
                }}
                className="rounded border border-[var(--border)] bg-[var(--bg)] px-2 py-1"
              >
                <option value="asc">{t.database.ascending}</option>
                <option value="desc">{t.database.descending}</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  const next = (activeView.config?.sorts || []).filter((_, i) => i !== idx);
                  saveViewConfig({ sorts: next });
                }}
                className="text-rose-600 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() =>
              saveViewConfig({
                sorts: [
                  ...(activeView.config?.sorts || []),
                  { propertyId: properties[0]?.id, direction: "asc" },
                ],
              })
            }
            className="text-[var(--accent)] hover:underline cursor-pointer"
          >
            + {t.database.sort}
          </button>
        </div>
      )}

      {openPanel === "group" && activeView && (
        <div className="rounded-[8px] bg-[var(--surface)] shadow-[var(--shadow-popover)] p-3 flex items-center gap-2 text-xs">
          <span>{t.database.group}:</span>
          <select
            value={activeView.config?.groupBy || ""}
            onChange={(e) => saveViewConfig({ groupBy: e.target.value || null })}
            className="rounded border border-[var(--border)] bg-[var(--bg)] px-2 py-1"
          >
            <option value="">{t.database.noGroup}</option>
            {properties
              .filter((p) => ["select", "status", "date", "checkbox"].includes(p.type))
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
        </div>
      )}

      {openPanel === "props" && (
        <div className="rounded-[8px] bg-[var(--surface)] shadow-[var(--shadow-popover)] p-3 space-y-2 text-xs">
          {properties.map((p, idx) => {
            const visibleSet = new Set(activeView?.config?.visiblePropertyIds || properties.map((x) => x.id));
            return (
              <div
                key={p.id}
                draggable
                onDragStart={() => setDragPropIdx(idx)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (dragPropIdx !== null) reorderProperties(dragPropIdx, idx);
                  setDragPropIdx(null);
                }}
                className="flex flex-wrap items-center gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-2"
              >
                <input
                  type="checkbox"
                  disabled={p.type === "title"}
                  checked={p.type === "title" || visibleSet.has(p.id)}
                  onChange={(e) => {
                    const next = new Set(visibleSet);
                    if (e.target.checked) next.add(p.id);
                    else next.delete(p.id);
                    saveViewConfig({ visiblePropertyIds: [...next] });
                  }}
                />
                <input
                  type="text"
                  value={p.name}
                  onChange={(e) => updatePropertyDef(p, { name: e.target.value })}
                  className="rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1 w-32"
                />
                <select
                  disabled={p.type === "title"}
                  value={p.type}
                  onChange={(e) => updatePropertyDef(p, { type: e.target.value })}
                  className="rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1"
                >
                  {DATABASE_PROPERTY_TYPES.map((pt) => (
                    <option key={pt} value={pt}>
                      {t.database.propTypes[pt] || pt}
                    </option>
                  ))}
                </select>

                {p.type === "formula" && (
                  <button
                    type="button"
                    onClick={() => setFormulaProp(p)}
                    className="rounded bg-[var(--accent-soft)] text-[var(--accent)] px-2 py-1 cursor-pointer"
                  >
                    {t.database.formulaEditor.title}
                  </button>
                )}

                {p.type === "relation" && (
                  <div className="flex items-center gap-1.5">
                    <select
                      value={p.config?.targetDatabaseId || databaseId}
                      onChange={(e) =>
                        updatePropertyDef(p, {
                          config: { ...(p.config || {}), targetDatabaseId: e.target.value },
                        })
                      }
                      className="rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-1"
                    >
                      {allDatabases.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.title}
                        </option>
                      ))}
                    </select>
                    <label className="inline-flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={Boolean(p.config?.twoWay)}
                        onChange={(e) =>
                          updatePropertyDef(p, {
                            config: { ...(p.config || {}), twoWay: e.target.checked },
                          })
                        }
                      />
                      <span>Two-way</span>
                    </label>
                  </div>
                )}

                {p.type === "rollup" && (
                  <RollupConfigInline
                    prop={p}
                    properties={properties}
                    allProperties={allProperties}
                    onUpdate={(cfg) => updatePropertyDef(p, { config: cfg })}
                  />
                )}
              </div>
            );
          })}

          <div className="flex items-center gap-2 pt-1">
            <select
              value=""
              onChange={(e) => {
                if (e.target.value) addProperty(e.target.value);
              }}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5"
            >
              <option value="">+ {t.database.newProperty}</option>
              {DATABASE_PROPERTY_TYPES.filter((pt) => pt !== "title").map((pt) => (
                <option key={pt} value={pt}>
                  {t.database.propTypes[pt] || pt}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {/* Active View Renderer */}
      {activeView?.type === "board" ? (
        <BoardView
          rows={displayedRows}
          properties={properties}
          visibleProps={visibleProps}
          viewConfig={activeView.config || {}}
          onUpdateProp={handleUpdateProp}
          onOpenSidePeek={(id) => setPeekRecordId(id)}
          t={t}
        />
      ) : activeView?.type === "gallery" ? (
        <GalleryView
          rows={displayedRows}
          visibleProps={visibleProps}
          viewConfig={activeView.config || {}}
          onOpenSidePeek={(id) => setPeekRecordId(id)}
          t={t}
        />
      ) : activeView?.type === "list" ? (
        <ListView
          rows={displayedRows}
          visibleProps={visibleProps}
          onOpenSidePeek={(id) => setPeekRecordId(id)}
          t={t}
        />
      ) : activeView?.type === "calendar" ? (
        <CalendarView
          rows={displayedRows}
          properties={properties}
          viewConfig={activeView.config || {}}
          onOpenSidePeek={(id) => setPeekRecordId(id)}
          t={t}
        />
      ) : activeView?.type === "timeline" ? (
        <TimelineView
          rows={displayedRows}
          properties={properties}
          viewConfig={activeView.config || {}}
          onChangeScale={(timelineScale) => saveViewConfig({ timelineScale })}
          onOpenSidePeek={(id) => setPeekRecordId(id)}
          t={t}
        />
      ) : (
        <TableView
          rows={displayedRows}
          visibleProps={visibleProps}
          allPages={allPages}
          allRelations={allRelations}
          userId={user?.id}
          calculations={activeView?.config?.calculations || {}}
          onChangeCalculation={(propId, calcType) =>
            saveViewConfig({
              calculations: {
                ...(activeView?.config?.calculations || {}),
                [propId]: calcType,
              },
            })
          }
          onUpdateTitle={handleUpdateTitle}
          onUpdateProp={handleUpdateProp}
          onUpdateRelations={handleUpdateRelations}
          onRunButtonAction={handleRunButtonAction}
          onOpenFormulaEditor={(p) => setFormulaProp(p)}
          onOpenSidePeek={(id) => setPeekRecordId(id)}
          t={t}
        />
      )}

      {formulaProp && (
        <FormulaEditorModal
          prop={formulaProp}
          properties={properties}
          sampleRecord={resolvedRows[0] || null}
          onSave={async (expression) => {
            await updatePropertyDef(formulaProp, {
              config: { ...(formulaProp.config || {}), expression },
            });
            setFormulaProp(null);
          }}
          onClose={() => setFormulaProp(null)}
        />
      )}

      {peekRecordId && (
        <RecordSidePeek
          recordId={peekRecordId}
          properties={properties}
          resolvedValues={
            resolvedRows.find((r) => r.record.id === peekRecordId)?.resolved || {}
          }
          allPages={allPages}
          allRelations={allRelations}
          onUpdateTitle={handleUpdateTitle}
          onUpdateProp={handleUpdateProp}
          onUpdateRelations={handleUpdateRelations}
          onRunButtonAction={handleRunButtonAction}
          onOpenFormulaEditor={(p) => setFormulaProp(p)}
          onClose={() => setPeekRecordId(null)}
        />
      )}
    </div>
  );
}

function RollupConfigInline({ prop, properties, allProperties, onUpdate }) {
  const relationProps = properties.filter((p) => p.type === "relation");
  const relProp = relationProps.find((p) => p.id === prop.config?.relationPropertyId);
  const targetDbId = relProp?.config?.targetDatabaseId;
  const targetProps = targetDbId
    ? allProperties.filter((p) => p.databaseId === targetDbId)
    : properties;
  const targetProp = targetProps.find((p) => p.id === prop.config?.targetPropertyId);
  const allowNumeric = targetProp?.type === "number";

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <select
        value={prop.config?.relationPropertyId || ""}
        onChange={(e) =>
          onUpdate({ ...(prop.config || {}), relationPropertyId: e.target.value })
        }
        className="rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-1"
      >
        <option value="">Relation...</option>
        {relationProps.map((rp) => (
          <option key={rp.id} value={rp.id}>
            {rp.name}
          </option>
        ))}
      </select>
      <select
        value={prop.config?.targetPropertyId || ""}
        onChange={(e) =>
          onUpdate({ ...(prop.config || {}), targetPropertyId: e.target.value })
        }
        className="rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-1"
      >
        <option value="">Target prop...</option>
        {targetProps.map((tp) => (
          <option key={tp.id} value={tp.id}>
            {tp.name}
          </option>
        ))}
      </select>
      <select
        value={prop.config?.aggregation || "count_all"}
        onChange={(e) =>
          onUpdate({ ...(prop.config || {}), aggregation: e.target.value })
        }
        className="rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-1"
      >
        {ROLLUP_AGGREGATIONS.filter((a) => allowNumeric || !isNumericRollupAgg(a)).map(
          (agg) => (
            <option key={agg} value={agg}>
              {agg}
            </option>
          ),
        )}
      </select>
    </div>
  );
}

function FilterBuilderPanel({ properties, filters, onChange, t }) {
  const rules = Array.isArray(filters.rules) ? filters.rules : [];

  function updateRule(idx, patch) {
    const next = [...rules];
    next[idx] = { ...next[idx], ...patch };
    onChange({ ...filters, rules: next });
  }

  return (
    <div className="rounded-[8px] bg-[var(--surface)] shadow-[var(--shadow-popover)] p-3 space-y-2 text-xs">
      <div className="flex items-center gap-2">
        <select
          value={filters.operator || "and"}
          onChange={(e) => onChange({ ...filters, operator: e.target.value })}
          className="rounded border border-[var(--border)] bg-[var(--bg)] px-2 py-1"
        >
          <option value="and">{t.database.and}</option>
          <option value="or">{t.database.or}</option>
        </select>
        <button
          type="button"
          onClick={() =>
            onChange({
              ...filters,
              rules: [
                ...rules,
                { propertyId: properties[0]?.id, op: "contains", value: "" },
              ],
            })
          }
          className="text-[var(--accent)] hover:underline cursor-pointer"
        >
          + {t.database.addRule}
        </button>
        <button
          type="button"
          onClick={() =>
            onChange({
              ...filters,
              rules: [
                ...rules,
                { operator: "or", rules: [{ propertyId: properties[0]?.id, op: "contains", value: "" }] },
              ],
            })
          }
          className="text-[var(--accent)] hover:underline cursor-pointer"
        >
          + {t.database.addFilterGroup}
        </button>
      </div>

      {rules.map((item, idx) =>
        item.rules ? (
          <div key={idx} className="ps-4 border-s-2 border-[var(--accent)]/40">
            <FilterBuilderPanel
              properties={properties}
              filters={item}
              onChange={(sub) => {
                const next = [...rules];
                next[idx] = sub;
                onChange({ ...filters, rules: next });
              }}
              t={t}
            />
          </div>
        ) : (
          <div key={idx} className="flex flex-wrap items-center gap-2">
            <select
              value={item.propertyId}
              onChange={(e) => updateRule(idx, { propertyId: e.target.value })}
              className="rounded border border-[var(--border)] bg-[var(--bg)] px-2 py-1"
            >
              {properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select
              value={item.op}
              onChange={(e) => updateRule(idx, { op: e.target.value })}
              className="rounded border border-[var(--border)] bg-[var(--bg)] px-2 py-1"
            >
              <option value="equals">equals</option>
              <option value="not_equals">not equals</option>
              <option value="contains">contains</option>
              <option value="not_contains">does not contain</option>
              <option value="is_empty">is empty</option>
              <option value="is_not_empty">is not empty</option>
              <option value="greater">greater</option>
              <option value="less">less</option>
              <option value="date_on">date on</option>
              <option value="date_before">date before</option>
              <option value="date_after">date after</option>
              <option value="checkbox_true">checked</option>
              <option value="checkbox_false">unchecked</option>
              <option value="includes">includes</option>
              <option value="does_not_include">does not include</option>
            </select>
            {!["is_empty", "is_not_empty", "checkbox_true", "checkbox_false"].includes(item.op) && (
              <input
                type="text"
                value={item.value || ""}
                onChange={(e) => updateRule(idx, { value: e.target.value })}
                className="rounded border border-[var(--border)] bg-[var(--bg)] px-2 py-1 w-32"
              />
            )}
            <button
              type="button"
              onClick={() =>
                onChange({ ...filters, rules: rules.filter((_, i) => i !== idx) })
              }
              className="text-rose-600 cursor-pointer"
            >
              ×
            </button>
          </div>
        ),
      )}
    </div>
  );
}
