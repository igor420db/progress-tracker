import {
  CATEGORIES,
  MATERIAL_STATUSES,
  getCategoryConfig,
  getSubcategoryLabel,
} from "./config.js";
import { formatRating } from "./utils.js";

const LIB_CATEGORIES = ["books", "film", "projects"];

export function formatDuration(totalMin) {
  const min = Math.round(Number(totalMin) || 0);
  if (min <= 0) return "";
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const rem = min % 60;
  return rem === 0 ? `${h}h` : `${h}h ${rem}m`;
}

export function computeMaterialProgress(mat, state) {
  const logs = state.entries.filter((e) => e.material_id === mat.id);
  const totalMin = logs.reduce((sum, e) => sum + (Number(e.details?.duration_min) || 0), 0);
  const pagesRead = logs.reduce((sum, e) => sum + (Number(e.details?.pages) || 0), 0);
  const ratings = logs
    .map((e) => e.rating ?? e.details?.rating)
    .filter((r) => r !== null && r !== undefined && r !== "")
    .map(Number);
  const avgRating = ratings.length > 0
    ? ratings.reduce((sum, v) => sum + v, 0) / ratings.length
    : null;

  const totalPages = Number(mat.meta?.total_pages) || 0;
  const totalDur = Number(mat.meta?.total_duration_min) || 0;
  const runtimeMin = Number(mat.meta?.duration_min) || 0;

  let pct = null;
  let watchedIds = new Set();
  let totalEps = 0;

  if (mat.subcategory === "book" && totalPages > 0) {
    pct = Math.min(100, Math.round((pagesRead / totalPages) * 100));
  } else if (mat.subcategory === "audiobook" && totalDur > 0) {
    pct = Math.min(100, Math.round((totalMin / totalDur) * 100));
  } else if (mat.subcategory === "series") {
    const eps = state.episodes.filter((ep) => ep.material_id === mat.id);
    totalEps = eps.length;
    watchedIds = new Set(logs.filter((e) => e.episode_id).map((e) => e.episode_id));
    if (totalEps > 0) {
      pct = Math.min(100, Math.round((watchedIds.size / totalEps) * 100));
    }
  }

  return {
    logs,
    totalMin,
    pagesRead,
    totalPages,
    totalDur,
    runtimeMin,
    avgRating,
    watchedIds,
    watchedCount: watchedIds.size,
    totalEps,
    pct,
  };
}

function parseTags(raw) {
  const seen = new Set();
  const out = [];
  for (const part of String(raw || "").split(",")) {
    const clean = part.trim().replace(/^#/, "");
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

function getCreatorLabel(category, subcategory) {
  if (category === "books") return "Author (optional)";
  if (category === "film") return subcategory === "series" ? "Creator / showrunner (optional)" : "Director (optional)";
  return "Stack / context (optional)";
}

function createBackIcon() {
  return `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
      <polyline points="15 18 9 12 15 6"></polyline>
    </svg>`;
}

function createEditIcon() {
  return `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <path d="M12 20h9"></path>
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"></path>
    </svg>`;
}

function createTrashIcon() {
  return `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <polyline points="3 6 5 6 21 6"></polyline>
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
      <path d="M10 11v6M14 11v6"></path>
    </svg>`;
}

export function initLibrary({ sb, state, onDataChanged, onLogPreset, showToast }) {
  const root = document.getElementById("library-root");

  const libState = {
    mode: "list", // "list" | "form" | "series"
    catFilter: "all",
    statusFilter: "all",
    search: "",
    editingMaterialId: null,
    formCategory: "books",
    formSubcategory: "book",
    formStatus: "active",
    activeSeriesId: null,
    epAddMode: "quick", // "quick" | "manual"
    manualSeasonNumber: null,
    editingEpisodeId: null,
  };

  function openList() {
    libState.mode = "list";
    libState.editingMaterialId = null;
    libState.editingEpisodeId = null;
    render();
  }

  function openCreateForm() {
    libState.mode = "form";
    libState.editingMaterialId = null;
    const defaultCat = libState.catFilter === "all" ? "books" : libState.catFilter;
    libState.formCategory = defaultCat;
    libState.formSubcategory = Object.keys(CATEGORIES[defaultCat].subcategories)[0];
    libState.formStatus = "active";
    render();
    window.scrollTo({ top: 0 });
  }

  function openEditForm(mat) {
    libState.mode = "form";
    libState.editingMaterialId = mat.id;
    libState.formCategory = mat.category;
    libState.formSubcategory = mat.subcategory;
    libState.formStatus = mat.status;
    render();
    window.scrollTo({ top: 0 });
  }

  function openSeriesDetail(seriesId) {
    libState.mode = "series";
    libState.activeSeriesId = seriesId;
    libState.editingEpisodeId = null;
    libState.manualSeasonNumber = null;
    render();
    window.scrollTo({ top: 0 });
  }

  function getFilteredMaterials() {
    const query = libState.search.trim().toLowerCase();
    return state.materials.filter((mat) => {
      if (libState.catFilter !== "all" && mat.category !== libState.catFilter) return false;
      if (libState.statusFilter !== "all" && mat.status !== libState.statusFilter) return false;
      if (query) {
        const hay = [
          mat.title,
          mat.creator || "",
          ...(Array.isArray(mat.tags) ? mat.tags : []),
        ].join(" ").toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
  }

  function renderListItems(container) {
    container.innerHTML = "";
    const items = getFilteredMaterials();

    if (items.length === 0) {
      const empty = document.createElement("div");
      empty.className = "surface-card placeholder-card";
      const t = document.createElement("h2");
      t.className = "placeholder-title";
      t.textContent = state.materials.length === 0 ? "Your library is empty" : "No matching items";
      const p = document.createElement("p");
      p.className = "placeholder-desc";
      p.textContent = state.materials.length === 0
        ? "Tap + Add to save books, audiobooks, movies, short films, series or projects."
        : "Try changing the filters or search query.";
      empty.appendChild(t);
      empty.appendChild(p);
      container.appendChild(empty);
      return;
    }

    for (const mat of items) {
      const catCfg = getCategoryConfig(mat.category);
      const statusCfg = MATERIAL_STATUSES[mat.status] || { label: mat.status, color: "#8e8e93" };
      const stats = computeMaterialProgress(mat, state);

      const card = document.createElement("article");
      card.className = "lib-card surface-card";

      const top = document.createElement("div");
      top.className = "lib-card-top";

      const titleWrap = document.createElement("div");
      titleWrap.className = "lib-card-titles";

      const metaLine = document.createElement("div");
      metaLine.className = "lib-card-kicker";
      const dot = document.createElement("span");
      dot.className = "chip-dot";
      dot.style.backgroundColor = catCfg.color;
      const subSpan = document.createElement("span");
      subSpan.textContent = getSubcategoryLabel(mat.category, mat.subcategory);
      metaLine.appendChild(dot);
      metaLine.appendChild(subSpan);
      titleWrap.appendChild(metaLine);

      const titleEl = document.createElement("h3");
      titleEl.className = "lib-card-title";
      titleEl.textContent = mat.title;
      titleWrap.appendChild(titleEl);

      if (mat.creator) {
        const creatorEl = document.createElement("div");
        creatorEl.className = "lib-card-creator";
        creatorEl.textContent = mat.creator;
        titleWrap.appendChild(creatorEl);
      }

      top.appendChild(titleWrap);

      const statusBadge = document.createElement("span");
      statusBadge.className = "status-badge";
      statusBadge.textContent = statusCfg.label;
      statusBadge.style.color = statusCfg.color;
      statusBadge.style.backgroundColor = `${statusCfg.color}22`;
      top.appendChild(statusBadge);

      card.appendChild(top);

      // Progress line
      const progParts = [];
      if (mat.subcategory === "book") {
        if (stats.totalPages > 0) {
          progParts.push(`${stats.pagesRead} / ${stats.totalPages} pages (${stats.pct}%)`);
        } else if (stats.pagesRead > 0) {
          progParts.push(`${stats.pagesRead} pages`);
        }
        if (stats.totalMin > 0) progParts.push(formatDuration(stats.totalMin));
      } else if (mat.subcategory === "audiobook") {
        if (stats.totalDur > 0) {
          progParts.push(`${formatDuration(stats.totalMin) || "0 min"} / ${formatDuration(stats.totalDur)} (${stats.pct}%)`);
        } else if (stats.totalMin > 0) {
          progParts.push(`${formatDuration(stats.totalMin)} listened`);
        } else {
          progParts.push("Not started");
        }
      } else if (mat.subcategory === "movie" || mat.subcategory === "short_film") {
        if (stats.runtimeMin > 0) progParts.push(`${stats.runtimeMin} min`);
        if (stats.logs.length > 0) progParts.push(`Logged ${stats.logs.length}×`);
        if (stats.avgRating !== null) progParts.push(`★ ${formatRating(stats.avgRating)}`);
      } else if (mat.subcategory === "series") {
        if (stats.totalEps > 0) {
          progParts.push(`${stats.watchedCount} / ${stats.totalEps} ep (${stats.pct}%)`);
        } else {
          progParts.push("No episodes yet");
        }
        if (stats.totalMin > 0) progParts.push(formatDuration(stats.totalMin));
      } else if (mat.subcategory === "project") {
        if (stats.logs.length > 0) {
          progParts.push(`${stats.logs.length} ${stats.logs.length === 1 ? "session" : "sessions"}`);
        }
        if (stats.totalMin > 0) progParts.push(formatDuration(stats.totalMin));
        else progParts.push("No time logged yet");
      }

      if (progParts.length > 0) {
        const progText = document.createElement("div");
        progText.className = "lib-progress-text";
        progText.textContent = progParts.join(" · ");
        card.appendChild(progText);
      }

      if (stats.pct !== null) {
        const track = document.createElement("div");
        track.className = "progress-track";
        const fill = document.createElement("div");
        fill.className = "progress-fill";
        fill.style.width = `${stats.pct}%`;
        fill.style.backgroundColor = mat.status === "completed" ? "var(--success)" : catCfg.color;
        track.appendChild(fill);
        card.appendChild(track);
      }

      if (Array.isArray(mat.tags) && mat.tags.length > 0) {
        const tagRow = document.createElement("div");
        tagRow.className = "tag-row";
        for (const tag of mat.tags) {
          const pill = document.createElement("span");
          pill.className = "tag-pill";
          pill.textContent = `#${tag}`;
          tagRow.appendChild(pill);
        }
        card.appendChild(tagRow);
      }

      const actions = document.createElement("div");
      actions.className = "lib-card-actions";

      const logBtn = document.createElement("button");
      logBtn.type = "button";
      logBtn.className = "mini-action-btn primary";
      logBtn.textContent = "Log";
      logBtn.addEventListener("click", () => {
        onLogPreset({
          category: mat.category,
          subcategory: mat.subcategory,
          materialId: mat.id,
        });
      });
      actions.appendChild(logBtn);

      if (mat.subcategory === "series") {
        const seasonsBtn = document.createElement("button");
        seasonsBtn.type = "button";
        seasonsBtn.className = "mini-action-btn";
        const sCount = state.seasons.filter((s) => s.material_id === mat.id).length;
        seasonsBtn.textContent = sCount > 0 ? `Seasons (${sCount})` : "Add seasons";
        seasonsBtn.addEventListener("click", () => openSeriesDetail(mat.id));
        actions.appendChild(seasonsBtn);
      }

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "trash-btn lib-edit-btn";
      editBtn.setAttribute("aria-label", "Edit material");
      editBtn.innerHTML = createEditIcon();
      editBtn.addEventListener("click", () => openEditForm(mat));
      actions.appendChild(editBtn);

      card.appendChild(actions);
      container.appendChild(card);
    }
  }

  function renderList() {
    root.innerHTML = "";

    const header = document.createElement("header");
    header.className = "page-header";
    const h1 = document.createElement("h1");
    h1.className = "page-title";
    h1.textContent = "Library";
    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "pill-add-btn";
    addBtn.textContent = "+ Add";
    addBtn.addEventListener("click", openCreateForm);
    header.appendChild(h1);
    header.appendChild(addBtn);
    root.appendChild(header);

    const catRow = document.createElement("div");
    catRow.className = "wrap-chips lib-filter-row";
    for (const key of ["all", ...LIB_CATEGORIES]) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip" + (libState.catFilter === key ? " active" : "");
      if (key === "all") {
        btn.textContent = "All";
      } else {
        const dot = document.createElement("span");
        dot.className = "chip-dot";
        dot.style.backgroundColor = CATEGORIES[key].color;
        const txt = document.createElement("span");
        txt.textContent = CATEGORIES[key].label;
        btn.appendChild(dot);
        btn.appendChild(txt);
      }
      btn.addEventListener("click", () => {
        libState.catFilter = key;
        renderList();
      });
      catRow.appendChild(btn);
    }
    root.appendChild(catRow);

    const statusRow = document.createElement("div");
    statusRow.className = "wrap-chips lib-filter-row";
    for (const key of ["all", ...Object.keys(MATERIAL_STATUSES)]) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip chip-sm" + (libState.statusFilter === key ? " active" : "");
      btn.textContent = key === "all" ? "Any status" : MATERIAL_STATUSES[key].label;
      btn.addEventListener("click", () => {
        libState.statusFilter = key;
        renderList();
      });
      statusRow.appendChild(btn);
    }
    root.appendChild(statusRow);

    const searchInput = document.createElement("input");
    searchInput.type = "search";
    searchInput.className = "bare-input lib-search";
    searchInput.placeholder = "Search title, creator or tag...";
    searchInput.value = libState.search;
    root.appendChild(searchInput);

    const itemsContainer = document.createElement("div");
    itemsContainer.className = "lib-list";
    root.appendChild(itemsContainer);

    searchInput.addEventListener("input", () => {
      libState.search = searchInput.value;
      renderListItems(itemsContainer);
    });

    renderListItems(itemsContainer);
  }

  function renderForm() {
    const editingMat = libState.editingMaterialId
      ? state.materials.find((m) => m.id === libState.editingMaterialId)
      : null;

    root.innerHTML = "";

    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "week-back-btn";
    backBtn.innerHTML = `${createBackIcon()}<span>Library</span>`;
    backBtn.addEventListener("click", openList);
    root.appendChild(backBtn);

    const header = document.createElement("header");
    header.className = "page-header";
    const h1 = document.createElement("h1");
    h1.className = "page-title";
    h1.textContent = editingMat ? "Edit material" : "New material";
    header.appendChild(h1);
    root.appendChild(header);

    const form = document.createElement("form");
    form.className = "log-form";

    // Category & subcategory (locked while editing to protect season/episode integrity)
    if (!editingMat) {
      const catGroup = document.createElement("div");
      catGroup.className = "field-group";
      const catLbl = document.createElement("span");
      catLbl.className = "section-label";
      catLbl.textContent = "Category";
      const catPills = document.createElement("div");
      catPills.className = "wrap-chips";

      for (const key of LIB_CATEGORIES) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "chip" + (libState.formCategory === key ? " active" : "");
        const dot = document.createElement("span");
        dot.className = "chip-dot";
        dot.style.backgroundColor = CATEGORIES[key].color;
        const txt = document.createElement("span");
        txt.textContent = CATEGORIES[key].label;
        btn.appendChild(dot);
        btn.appendChild(txt);
        btn.addEventListener("click", () => {
          libState.formCategory = key;
          libState.formSubcategory = Object.keys(CATEGORIES[key].subcategories)[0];
          renderForm();
        });
        catPills.appendChild(btn);
      }

      catGroup.appendChild(catLbl);
      catGroup.appendChild(catPills);
      form.appendChild(catGroup);

      const subKeys = Object.keys(CATEGORIES[libState.formCategory].subcategories);
      if (subKeys.length > 1) {
        const subGroup = document.createElement("div");
        subGroup.className = "field-group";
        const subLbl = document.createElement("span");
        subLbl.className = "section-label";
        subLbl.textContent = "Type";
        const subPills = document.createElement("div");
        subPills.className = "wrap-chips";

        for (const subKey of subKeys) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "chip" + (libState.formSubcategory === subKey ? " active" : "");
          btn.textContent = CATEGORIES[libState.formCategory].subcategories[subKey].label;
          btn.addEventListener("click", () => {
            libState.formSubcategory = subKey;
            renderForm();
          });
          subPills.appendChild(btn);
        }

        subGroup.appendChild(subLbl);
        subGroup.appendChild(subPills);
        form.appendChild(subGroup);
      }
    } else {
      const fixedInfo = document.createElement("div");
      fixedInfo.className = "lib-card-kicker";
      const dot = document.createElement("span");
      dot.className = "chip-dot";
      dot.style.backgroundColor = getCategoryConfig(editingMat.category).color;
      const txt = document.createElement("span");
      txt.textContent = `${getCategoryConfig(editingMat.category).label} · ${getSubcategoryLabel(editingMat.category, editingMat.subcategory)}`;
      fixedInfo.appendChild(dot);
      fixedInfo.appendChild(txt);
      form.appendChild(fixedInfo);
    }

    // Main metadata card
    const card = document.createElement("div");
    card.className = "surface-card form-surface";

    const titleWrap = document.createElement("div");
    titleWrap.className = "field-stack";
    const titleLbl = document.createElement("label");
    titleLbl.className = "field-label";
    titleLbl.htmlFor = "mat-title";
    titleLbl.textContent = "Title";
    const titleInput = document.createElement("input");
    titleInput.id = "mat-title";
    titleInput.type = "text";
    titleInput.className = "bare-input";
    titleInput.required = true;
    titleInput.value = editingMat?.title || "";
    titleInput.placeholder = libState.formCategory === "projects"
      ? "e.g. Brake Light PCB"
      : libState.formCategory === "books"
        ? "e.g. 27 śmierci Toby'ego Obeda"
        : "e.g. Breaking Bad";
    titleWrap.appendChild(titleLbl);
    titleWrap.appendChild(titleInput);
    card.appendChild(titleWrap);

    const creatorWrap = document.createElement("div");
    creatorWrap.className = "field-stack";
    const creatorLbl = document.createElement("label");
    creatorLbl.className = "field-label";
    creatorLbl.htmlFor = "mat-creator";
    creatorLbl.textContent = getCreatorLabel(libState.formCategory, libState.formSubcategory);
    const creatorInput = document.createElement("input");
    creatorInput.id = "mat-creator";
    creatorInput.type = "text";
    creatorInput.className = "bare-input";
    creatorInput.value = editingMat?.creator || "";
    creatorInput.placeholder = libState.formCategory === "books"
      ? "e.g. Paweł Reszka"
      : libState.formCategory === "film"
        ? "e.g. Vince Gilligan"
        : "e.g. Altium, STM32, C++";
    creatorWrap.appendChild(creatorLbl);
    creatorWrap.appendChild(creatorInput);
    card.appendChild(creatorWrap);

    // Conditional meta field
    let metaInput = null;
    if (libState.formSubcategory === "book") {
      const mWrap = document.createElement("div");
      mWrap.className = "field-stack";
      const mLbl = document.createElement("label");
      mLbl.className = "field-label";
      mLbl.htmlFor = "mat-total-pages";
      mLbl.textContent = "Total pages";
      metaInput = document.createElement("input");
      metaInput.id = "mat-total-pages";
      metaInput.type = "number";
      metaInput.className = "bare-input";
      metaInput.min = "1";
      metaInput.required = true;
      metaInput.inputMode = "numeric";
      metaInput.placeholder = "e.g. 240";
      metaInput.value = editingMat?.meta?.total_pages ?? "";
      mWrap.appendChild(mLbl);
      mWrap.appendChild(metaInput);
      card.appendChild(mWrap);
    } else if (libState.formSubcategory === "audiobook") {
      const mWrap = document.createElement("div");
      mWrap.className = "field-stack";
      const mLbl = document.createElement("label");
      mLbl.className = "field-label";
      mLbl.htmlFor = "mat-total-dur";
      mLbl.textContent = "Total duration (min, optional)";
      metaInput = document.createElement("input");
      metaInput.id = "mat-total-dur";
      metaInput.type = "number";
      metaInput.className = "bare-input";
      metaInput.min = "1";
      metaInput.inputMode = "numeric";
      metaInput.placeholder = "Leave blank if unknown";
      metaInput.value = editingMat?.meta?.total_duration_min ?? "";
      mWrap.appendChild(mLbl);
      mWrap.appendChild(metaInput);
      card.appendChild(mWrap);
    } else if (libState.formSubcategory === "movie" || libState.formSubcategory === "short_film") {
      const mWrap = document.createElement("div");
      mWrap.className = "field-stack";
      const mLbl = document.createElement("label");
      mLbl.className = "field-label";
      mLbl.htmlFor = "mat-runtime";
      mLbl.textContent = "Duration (min, optional)";
      metaInput = document.createElement("input");
      metaInput.id = "mat-runtime";
      metaInput.type = "number";
      metaInput.className = "bare-input";
      metaInput.min = "1";
      metaInput.inputMode = "numeric";
      metaInput.placeholder = libState.formSubcategory === "short_film" ? "e.g. 15" : "e.g. 109";
      metaInput.value = editingMat?.meta?.duration_min ?? "";
      mWrap.appendChild(mLbl);
      mWrap.appendChild(metaInput);
      card.appendChild(mWrap);
    } else if (libState.formSubcategory === "series" && !editingMat) {
      const hint = document.createElement("p");
      hint.className = "field-hint";
      hint.textContent = "Save the series first, then add seasons and episodes (Quick add or Add manually).";
      card.appendChild(hint);
    }

    // Status pills
    const statusWrap = document.createElement("div");
    statusWrap.className = "field-stack";
    const statusLbl = document.createElement("span");
    statusLbl.className = "field-label";
    statusLbl.textContent = "Status";
    const statusPills = document.createElement("div");
    statusPills.className = "wrap-chips";
    for (const [sKey, sCfg] of Object.entries(MATERIAL_STATUSES)) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip" + (libState.formStatus === sKey ? " active" : "");
      btn.textContent = sCfg.label;
      btn.addEventListener("click", () => {
        libState.formStatus = sKey;
        for (const other of statusPills.querySelectorAll(".chip")) {
          other.classList.toggle("active", other === btn);
        }
      });
      statusPills.appendChild(btn);
    }
    statusWrap.appendChild(statusLbl);
    statusWrap.appendChild(statusPills);
    card.appendChild(statusWrap);

    // Tags
    const tagsWrap = document.createElement("div");
    tagsWrap.className = "field-stack";
    const tagsLbl = document.createElement("label");
    tagsLbl.className = "field-label";
    tagsLbl.htmlFor = "mat-tags";
    tagsLbl.textContent = "Tags (optional, comma-separated)";
    const tagsInput = document.createElement("input");
    tagsInput.id = "mat-tags";
    tagsInput.type = "text";
    tagsInput.className = "bare-input";
    tagsInput.placeholder = "e.g. top500letterboxd, non-fiction";
    tagsInput.value = Array.isArray(editingMat?.tags) ? editingMat.tags.join(", ") : "";
    tagsWrap.appendChild(tagsLbl);
    tagsWrap.appendChild(tagsInput);
    card.appendChild(tagsWrap);

    form.appendChild(card);

    const saveBtn = document.createElement("button");
    saveBtn.type = "submit";
    saveBtn.className = "btn btn-primary";
    saveBtn.textContent = editingMat ? "Save changes" : "Add to Library";
    form.appendChild(saveBtn);

    if (editingMat) {
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn btn-danger-soft";
      delBtn.textContent = "Delete from Library";
      delBtn.addEventListener("click", async () => {
        if (!confirm(`Delete "${editingMat.title}" from Library? Past logs will stay in Calendar.`)) return;
        const { error } = await sb.from("materials").delete().eq("id", editingMat.id);
        if (error) {
          showToast(error.message, "error");
          return;
        }
        libState.mode = "list";
        libState.editingMaterialId = null;
        await onDataChanged();
        showToast("Deleted from Library", "success");
      });
      form.appendChild(delBtn);
    }

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const title = titleInput.value.trim();
      if (!title) return;

      const meta = { ...(editingMat?.meta || {}) };
      if (libState.formSubcategory === "book") {
        meta.total_pages = Number(metaInput.value);
      } else if (libState.formSubcategory === "audiobook") {
        const val = metaInput.value.trim();
        if (val === "") delete meta.total_duration_min;
        else meta.total_duration_min = Number(val);
      } else if (libState.formSubcategory === "movie" || libState.formSubcategory === "short_film") {
        const val = metaInput.value.trim();
        if (val === "") delete meta.duration_min;
        else meta.duration_min = Number(val);
      }

      const payload = {
        category: libState.formCategory,
        subcategory: libState.formSubcategory,
        title,
        creator: creatorInput.value.trim() || null,
        status: libState.formStatus,
        tags: parseTags(tagsInput.value),
        meta,
      };

      saveBtn.disabled = true;
      try {
        if (editingMat) {
          const { error } = await sb.from("materials").update(payload).eq("id", editingMat.id);
          if (error) {
            showToast(error.message, "error");
            return;
          }
          libState.mode = editingMat.subcategory === "series" && libState.activeSeriesId === editingMat.id ? "series" : "list";
          libState.editingMaterialId = null;
          await onDataChanged();
          showToast("Material updated", "success");
        } else {
          const { data, error } = await sb.from("materials").insert(payload).select().single();
          if (error) {
            showToast(error.message, "error");
            return;
          }
          if (data.subcategory === "series") {
            libState.mode = "series";
            libState.activeSeriesId = data.id;
            libState.epAddMode = "quick";
          } else {
            libState.mode = "list";
          }
          await onDataChanged();
          showToast("Added to Library", "success");
        }
      } finally {
        saveBtn.disabled = false;
      }
    });

    root.appendChild(form);
  }

  async function ensureSeason(materialId, seasonNumber, seasonTitle = null) {
    const existing = state.seasons.find(
      (s) => s.material_id === materialId && s.season_number === seasonNumber
    );
    if (existing) {
      if (seasonTitle && !existing.title) {
        await sb.from("seasons").update({ title: seasonTitle }).eq("id", existing.id);
      }
      return { season: existing, created: false };
    }

    const { data, error } = await sb
      .from("seasons")
      .insert({
        material_id: materialId,
        season_number: seasonNumber,
        title: seasonTitle || null,
      })
      .select()
      .single();

    if (error) throw error;
    return { season: data, created: true };
  }

  function renderSeriesDetail() {
    const mat = state.materials.find((m) => m.id === libState.activeSeriesId);
    if (!mat) {
      openList();
      return;
    }

    const stats = computeMaterialProgress(mat, state);
    const seasons = state.seasons
      .filter((s) => s.material_id === mat.id)
      .sort((a, b) => a.season_number - b.season_number);
    const nextSeasonNum = seasons.length > 0
      ? Math.max(...seasons.map((s) => s.season_number)) + 1
      : 1;

    root.innerHTML = "";

    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "week-back-btn";
    backBtn.innerHTML = `${createBackIcon()}<span>Library</span>`;
    backBtn.addEventListener("click", openList);
    root.appendChild(backBtn);

    const headerCard = document.createElement("div");
    headerCard.className = "surface-card series-hero";
    const heroTop = document.createElement("div");
    heroTop.className = "lib-card-top";
    const heroTitles = document.createElement("div");
    heroTitles.className = "lib-card-titles";
    const h1 = document.createElement("h1");
    h1.className = "series-title";
    h1.textContent = mat.title;
    heroTitles.appendChild(h1);
    if (mat.creator) {
      const c = document.createElement("div");
      c.className = "lib-card-creator";
      c.textContent = mat.creator;
      heroTitles.appendChild(c);
    }
    heroTop.appendChild(heroTitles);

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "trash-btn lib-edit-btn";
    editBtn.setAttribute("aria-label", "Edit series");
    editBtn.innerHTML = createEditIcon();
    editBtn.addEventListener("click", () => openEditForm(mat));
    heroTop.appendChild(editBtn);
    headerCard.appendChild(heroTop);

    const summaryLine = document.createElement("div");
    summaryLine.className = "lib-progress-text";
    const sumParts = [
      `${seasons.length} ${seasons.length === 1 ? "season" : "seasons"}`,
      `${stats.watchedCount} / ${stats.totalEps} ep`,
    ];
    if (stats.totalMin > 0) sumParts.push(formatDuration(stats.totalMin));
    summaryLine.textContent = sumParts.join(" · ");
    headerCard.appendChild(summaryLine);

    if (stats.pct !== null) {
      const track = document.createElement("div");
      track.className = "progress-track";
      const fill = document.createElement("div");
      fill.className = "progress-fill";
      fill.style.width = `${stats.pct}%`;
      fill.style.backgroundColor = mat.status === "completed" ? "var(--success)" : CATEGORIES.film.color;
      track.appendChild(fill);
      headerCard.appendChild(track);
    }

    const logSeriesBtn = document.createElement("button");
    logSeriesBtn.type = "button";
    logSeriesBtn.className = "mini-action-btn primary";
    logSeriesBtn.textContent = "Log series";
    logSeriesBtn.addEventListener("click", () => {
      onLogPreset({ category: "film", subcategory: "series", materialId: mat.id });
    });
    const heroActions = document.createElement("div");
    heroActions.className = "lib-card-actions";
    heroActions.appendChild(logSeriesBtn);
    headerCard.appendChild(heroActions);

    root.appendChild(headerCard);

    // Add season / episodes card (Quick add vs Add manually)
    const addCard = document.createElement("div");
    addCard.className = "surface-card form-surface section-block";
    addCard.id = "series-add-card";

    const addHeader = document.createElement("div");
    addHeader.className = "rating-header";
    const addTitle = document.createElement("span");
    addTitle.className = "section-label";
    addTitle.style.margin = "0";
    addTitle.textContent = "Add episodes";

    const seg = document.createElement("div");
    seg.className = "segmented";
    for (const [mKey, mLabel] of [["quick", "Quick add"], ["manual", "Manual"]]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "seg-btn" + (libState.epAddMode === mKey ? " active" : "");
      b.textContent = mLabel;
      b.addEventListener("click", () => {
        libState.epAddMode = mKey;
        renderSeriesDetail();
      });
      seg.appendChild(b);
    }
    addHeader.appendChild(addTitle);
    addHeader.appendChild(seg);
    addCard.appendChild(addHeader);

    if (libState.epAddMode === "quick") {
      const qForm = document.createElement("form");
      qForm.className = "inline-form-grid";

      const row1 = document.createElement("div");
      row1.className = "two-col";
      const sWrap = document.createElement("div");
      sWrap.className = "field-stack";
      sWrap.innerHTML = `<label class="field-label" for="qa-season">Season #</label>`;
      const sIn = document.createElement("input");
      sIn.id = "qa-season";
      sIn.type = "number";
      sIn.className = "bare-input";
      sIn.min = "1";
      sIn.required = true;
      sIn.value = String(nextSeasonNum);
      sWrap.appendChild(sIn);

      const cWrap = document.createElement("div");
      cWrap.className = "field-stack";
      cWrap.innerHTML = `<label class="field-label" for="qa-count">Episodes</label>`;
      const cIn = document.createElement("input");
      cIn.id = "qa-count";
      cIn.type = "number";
      cIn.className = "bare-input";
      cIn.min = "1";
      cIn.max = "200";
      cIn.required = true;
      cIn.value = "10";
      cWrap.appendChild(cIn);

      row1.appendChild(sWrap);
      row1.appendChild(cWrap);
      qForm.appendChild(row1);

      const row2 = document.createElement("div");
      row2.className = "two-col";
      const dWrap = document.createElement("div");
      dWrap.className = "field-stack";
      dWrap.innerHTML = `<label class="field-label" for="qa-dur">Default min (opt.)</label>`;
      const dIn = document.createElement("input");
      dIn.id = "qa-dur";
      dIn.type = "number";
      dIn.className = "bare-input";
      dIn.min = "1";
      dIn.placeholder = "e.g. 45";
      dWrap.appendChild(dIn);

      const tWrap = document.createElement("div");
      tWrap.className = "field-stack";
      tWrap.innerHTML = `<label class="field-label" for="qa-title">Season title (opt.)</label>`;
      const tIn = document.createElement("input");
      tIn.id = "qa-title";
      tIn.type = "text";
      tIn.className = "bare-input";
      tIn.placeholder = "Optional";
      tWrap.appendChild(tIn);

      row2.appendChild(dWrap);
      row2.appendChild(tWrap);
      qForm.appendChild(row2);

      const submitBtn = document.createElement("button");
      submitBtn.type = "submit";
      submitBtn.className = "btn btn-primary";
      submitBtn.textContent = "Add whole season";
      qForm.appendChild(submitBtn);

      qForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const sNum = Number(sIn.value);
        const count = Number(cIn.value);
        const durRaw = dIn.value.trim();
        const defaultDur = durRaw === "" ? null : Number(durRaw);
        const sTitle = tIn.value.trim() || null;

        submitBtn.disabled = true;
        try {
          const { season } = await ensureSeason(mat.id, sNum, sTitle);
          const existingNums = new Set(
            state.episodes
              .filter((ep) => ep.season_id === season.id)
              .map((ep) => ep.episode_number)
          );

          const toInsert = [];
          for (let n = 1; n <= count; n++) {
            if (!existingNums.has(n)) {
              toInsert.push({
                material_id: mat.id,
                season_id: season.id,
                episode_number: n,
                duration_min: defaultDur,
              });
            }
          }

          if (toInsert.length === 0) {
            showToast(`Season ${sNum} already has episodes 1–${count}`, "error");
            return;
          }

          const { error } = await sb.from("episodes").insert(toInsert);
          if (error) {
            showToast(error.message, "error");
            return;
          }

          await onDataChanged();
          showToast(`Added ${toInsert.length} ep to Season ${sNum}`, "success");
        } catch (err) {
          showToast(err.message || "Could not add season", "error");
        } finally {
          submitBtn.disabled = false;
        }
      });

      addCard.appendChild(qForm);
    } else {
      const mForm = document.createElement("form");
      mForm.className = "inline-form-grid";

      const targetSeasonNum = libState.manualSeasonNumber
        || (seasons.length > 0 ? seasons[seasons.length - 1].season_number : 1);
      const targetSeason = seasons.find((s) => s.season_number === targetSeasonNum);
      const targetEps = targetSeason
        ? state.episodes.filter((ep) => ep.season_id === targetSeason.id)
        : [];
      const nextEpNum = targetEps.length > 0
        ? Math.max(...targetEps.map((ep) => ep.episode_number)) + 1
        : 1;

      const row1 = document.createElement("div");
      row1.className = "two-col";
      const sWrap = document.createElement("div");
      sWrap.className = "field-stack";
      sWrap.innerHTML = `<label class="field-label" for="ma-season">Season #</label>`;
      const sIn = document.createElement("input");
      sIn.id = "ma-season";
      sIn.type = "number";
      sIn.className = "bare-input";
      sIn.min = "1";
      sIn.required = true;
      sIn.value = String(targetSeasonNum);
      sWrap.appendChild(sIn);

      const eWrap = document.createElement("div");
      eWrap.className = "field-stack";
      eWrap.innerHTML = `<label class="field-label" for="ma-ep">Episode #</label>`;
      const eIn = document.createElement("input");
      eIn.id = "ma-ep";
      eIn.type = "number";
      eIn.className = "bare-input";
      eIn.min = "1";
      eIn.required = true;
      eIn.value = String(nextEpNum);
      eWrap.appendChild(eIn);

      row1.appendChild(sWrap);
      row1.appendChild(eWrap);
      mForm.appendChild(row1);

      const row2 = document.createElement("div");
      row2.className = "two-col";
      const tWrap = document.createElement("div");
      tWrap.className = "field-stack";
      tWrap.innerHTML = `<label class="field-label" for="ma-title">Title (opt.)</label>`;
      const tIn = document.createElement("input");
      tIn.id = "ma-title";
      tIn.type = "text";
      tIn.className = "bare-input";
      tIn.placeholder = "e.g. Pilot";
      tWrap.appendChild(tIn);

      const dWrap = document.createElement("div");
      dWrap.className = "field-stack";
      dWrap.innerHTML = `<label class="field-label" for="ma-dur">Minutes (opt.)</label>`;
      const dIn = document.createElement("input");
      dIn.id = "ma-dur";
      dIn.type = "number";
      dIn.className = "bare-input";
      dIn.min = "0";
      dIn.placeholder = "e.g. 58";
      dWrap.appendChild(dIn);

      row2.appendChild(tWrap);
      row2.appendChild(dWrap);
      mForm.appendChild(row2);

      const submitBtn = document.createElement("button");
      submitBtn.type = "submit";
      submitBtn.className = "btn btn-primary";
      submitBtn.textContent = "Add episode";
      mForm.appendChild(submitBtn);

      mForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const sNum = Number(sIn.value);
        const epNum = Number(eIn.value);
        const epTitle = tIn.value.trim() || null;
        const durRaw = dIn.value.trim();
        const dur = durRaw === "" ? null : Number(durRaw);

        submitBtn.disabled = true;
        try {
          const { season } = await ensureSeason(mat.id, sNum);
          const dup = state.episodes.some(
            (ep) => ep.season_id === season.id && ep.episode_number === epNum
          );
          if (dup) {
            showToast(`S${sNum}E${epNum} already exists`, "error");
            return;
          }

          const { error } = await sb.from("episodes").insert({
            material_id: mat.id,
            season_id: season.id,
            episode_number: epNum,
            title: epTitle,
            duration_min: dur,
          });
          if (error) {
            showToast(error.message, "error");
            return;
          }

          libState.manualSeasonNumber = sNum;
          await onDataChanged();
          showToast(`Added S${sNum}E${epNum}`, "success");
        } catch (err) {
          showToast(err.message || "Could not add episode", "error");
        } finally {
          submitBtn.disabled = false;
        }
      });

      addCard.appendChild(mForm);
    }

    root.appendChild(addCard);

    // Seasons & episodes list
    const listWrap = document.createElement("div");
    listWrap.className = "section-block seasons-list";

    if (seasons.length === 0) {
      const empty = document.createElement("p");
      empty.className = "hint-text";
      empty.textContent = "No seasons added yet. Use Quick add or Manual above.";
      listWrap.appendChild(empty);
    }

    for (const season of seasons) {
      const eps = state.episodes
        .filter((ep) => ep.season_id === season.id)
        .sort((a, b) => a.episode_number - b.episode_number);
      const sWatched = eps.filter((ep) => stats.watchedIds.has(ep.id)).length;
      const sDur = eps.reduce((sum, ep) => sum + (Number(ep.duration_min) || 0), 0);

      const sCard = document.createElement("div");
      sCard.className = "surface-card season-card";

      const sHead = document.createElement("div");
      sHead.className = "season-header";
      const sInfo = document.createElement("div");
      sInfo.className = "season-info";
      const sTitle = document.createElement("h3");
      sTitle.className = "season-title";
      sTitle.textContent = season.title
        ? `Season ${season.season_number} · ${season.title}`
        : `Season ${season.season_number}`;
      const sMeta = document.createElement("span");
      sMeta.className = "season-meta";
      sMeta.textContent = `${sWatched} / ${eps.length} ep${sDur > 0 ? ` · ${formatDuration(sDur)}` : ""}`;
      sInfo.appendChild(sTitle);
      sInfo.appendChild(sMeta);
      sHead.appendChild(sInfo);

      const sActions = document.createElement("div");
      sActions.className = "season-actions";

      const logSeasonBtn = document.createElement("button");
      logSeasonBtn.type = "button";
      logSeasonBtn.className = "mini-action-btn";
      logSeasonBtn.textContent = "Log";
      logSeasonBtn.addEventListener("click", () => {
        onLogPreset({
          category: "film",
          subcategory: "series",
          materialId: mat.id,
          seasonId: season.id,
        });
      });
      sActions.appendChild(logSeasonBtn);

      const plusEpBtn = document.createElement("button");
      plusEpBtn.type = "button";
      plusEpBtn.className = "mini-action-btn";
      plusEpBtn.textContent = "+ Ep";
      plusEpBtn.addEventListener("click", () => {
        libState.epAddMode = "manual";
        libState.manualSeasonNumber = season.season_number;
        renderSeriesDetail();
        document.getElementById("series-add-card")?.scrollIntoView({ behavior: "smooth" });
      });
      sActions.appendChild(plusEpBtn);

      const delSeasonBtn = document.createElement("button");
      delSeasonBtn.type = "button";
      delSeasonBtn.className = "trash-btn";
      delSeasonBtn.setAttribute("aria-label", "Delete season");
      delSeasonBtn.innerHTML = createTrashIcon();
      delSeasonBtn.addEventListener("click", async () => {
        if (!confirm(`Delete Season ${season.season_number} and all its episodes?`)) return;
        const { error } = await sb.from("seasons").delete().eq("id", season.id);
        if (error) {
          showToast(error.message, "error");
          return;
        }
        await onDataChanged();
        showToast("Season deleted", "success");
      });
      sActions.appendChild(delSeasonBtn);

      sHead.appendChild(sActions);
      sCard.appendChild(sHead);

      if (eps.length > 0) {
        const epList = document.createElement("div");
        epList.className = "episode-list";

        for (const ep of eps) {
          if (libState.editingEpisodeId === ep.id) {
            const editRow = document.createElement("form");
            editRow.className = "episode-edit-row";

            const epTag = document.createElement("span");
            epTag.className = "ep-num";
            epTag.textContent = `E${ep.episode_number}`;

            const tIn = document.createElement("input");
            tIn.type = "text";
            tIn.className = "bare-input compact-input";
            tIn.placeholder = "Title";
            tIn.value = ep.title || "";

            const dIn = document.createElement("input");
            dIn.type = "number";
            dIn.className = "bare-input compact-input dur-input";
            dIn.min = "0";
            dIn.placeholder = "min";
            dIn.value = ep.duration_min ?? "";

            const saveEpBtn = document.createElement("button");
            saveEpBtn.type = "submit";
            saveEpBtn.className = "mini-action-btn primary";
            saveEpBtn.textContent = "Save";

            const cancelBtn = document.createElement("button");
            cancelBtn.type = "button";
            cancelBtn.className = "mini-action-btn";
            cancelBtn.textContent = "Cancel";
            cancelBtn.addEventListener("click", () => {
              libState.editingEpisodeId = null;
              renderSeriesDetail();
            });

            editRow.appendChild(epTag);
            editRow.appendChild(tIn);
            editRow.appendChild(dIn);
            editRow.appendChild(saveEpBtn);
            editRow.appendChild(cancelBtn);

            editRow.addEventListener("submit", async (e) => {
              e.preventDefault();
              const durVal = dIn.value.trim();
              const { error } = await sb
                .from("episodes")
                .update({
                  title: tIn.value.trim() || null,
                  duration_min: durVal === "" ? null : Number(durVal),
                })
                .eq("id", ep.id);
              if (error) {
                showToast(error.message, "error");
                return;
              }
              libState.editingEpisodeId = null;
              await onDataChanged();
              showToast(`Updated S${season.season_number}E${ep.episode_number}`, "success");
            });

            epList.appendChild(editRow);
            continue;
          }

          const isWatched = stats.watchedIds.has(ep.id);
          const epRow = document.createElement("div");
          epRow.className = "episode-row";

          const left = document.createElement("div");
          left.className = "episode-left";
          const epNum = document.createElement("span");
          epNum.className = "ep-num" + (isWatched ? " watched" : "");
          epNum.textContent = `E${ep.episode_number}`;
          const epText = document.createElement("div");
          epText.className = "episode-text";
          const epName = document.createElement("span");
          epName.className = "episode-title";
          epName.textContent = ep.title || `Episode ${ep.episode_number}`;
          const epDur = document.createElement("span");
          epDur.className = "episode-meta";
          epDur.textContent = ep.duration_min != null ? `${ep.duration_min} min` : "No duration";
          epText.appendChild(epName);
          epText.appendChild(epDur);
          left.appendChild(epNum);
          left.appendChild(epText);

          const right = document.createElement("div");
          right.className = "episode-right";

          const logEpBtn = document.createElement("button");
          logEpBtn.type = "button";
          logEpBtn.className = "mini-action-btn";
          logEpBtn.textContent = isWatched ? "Again" : "Log";
          logEpBtn.addEventListener("click", () => {
            onLogPreset({
              category: "film",
              subcategory: "series",
              materialId: mat.id,
              seasonId: season.id,
              episodeId: ep.id,
            });
          });
          right.appendChild(logEpBtn);

          const editEpBtn = document.createElement("button");
          editEpBtn.type = "button";
          editEpBtn.className = "trash-btn";
          editEpBtn.setAttribute("aria-label", "Edit episode");
          editEpBtn.innerHTML = createEditIcon();
          editEpBtn.addEventListener("click", () => {
            libState.editingEpisodeId = ep.id;
            renderSeriesDetail();
          });
          right.appendChild(editEpBtn);

          const delEpBtn = document.createElement("button");
          delEpBtn.type = "button";
          delEpBtn.className = "trash-btn";
          delEpBtn.setAttribute("aria-label", "Delete episode");
          delEpBtn.innerHTML = createTrashIcon();
          delEpBtn.addEventListener("click", async () => {
            if (!confirm(`Delete S${season.season_number}E${ep.episode_number}?`)) return;
            const { error } = await sb.from("episodes").delete().eq("id", ep.id);
            if (error) {
              showToast(error.message, "error");
              return;
            }
            await onDataChanged();
            showToast("Episode deleted", "success");
          });
          right.appendChild(delEpBtn);

          epRow.appendChild(left);
          epRow.appendChild(right);
          epList.appendChild(epRow);
        }

        sCard.appendChild(epList);
      }

      listWrap.appendChild(sCard);
    }

    root.appendChild(listWrap);
  }

  function render() {
    if (libState.mode === "form") {
      renderForm();
    } else if (libState.mode === "series") {
      renderSeriesDetail();
    } else {
      renderList();
    }
  }

  return {
    render,
    refreshIfSafe() {
      // Avoid wiping unsaved text in an open create/edit form
      if (libState.mode === "form") return;
      if (libState.mode === "series" && libState.editingEpisodeId) return;
      render();
    },
    openCreateForm,
  };
}