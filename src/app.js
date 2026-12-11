/**
 * NYC Housing Tracker — app.js
 *
 * All data (ZAP, HPD, DOB) loads live from NYC Open Data (Socrata).
 */

const API_BASE = 'https://data.cityofnewyork.us/resource';
const DATASETS = {
  zap: 'hgx4-8ukb',          // ZAP Project Data
  hpdBuildings: 'hg8x-zxpr', // HPD Affordable Housing Production by Building
  dobNow: 'w9ak-ipjd',       // DOB NOW: Build – Job Application Filings
};

// Charter amendment effective date
const CHARTER_EFFECTIVE = new Date('2025-11-04');

// ULURP stage ordering for pipeline display
const STAGE_ORDER = [
  'Filed',
  'Noticed',
  'In Public Review',
  'Completed',
];

// Milestone-to-stage mapping based on ZAP current_milestone patterns
const MILESTONE_STAGE_MAP = {
  'Prepare Filed': 'Pre-Filing',
  'Review Filed': 'Filed / Under Review',
  'Review Draft': 'Filed / Under Review',
  'Project Readiness': 'Pre-Certification',
  'Community Board Referral': 'Community Board',
  'Borough President Referral': 'Borough President',
  'Borough Board Referral': 'Borough Board',
  'CPC Review': 'City Planning Commission',
  'Review Session': 'City Planning Commission',
  'City Council Review': 'City Council',
  'City Council Vote': 'City Council',
  'Mayoral Review': 'Mayor',
  'Final Letter Sent': 'Final Letter Sent (closing out)',
  'Project Completed': 'Final Letter Sent (closing out)',
};

// Community district names (partial — covers key ones)
const CD_NAMES = {
  'M01': 'Lower Manhattan', 'M02': 'Greenwich Village', 'M03': 'Lower East Side',
  'M04': 'Clinton/Chelsea', 'M05': 'Midtown', 'M06': 'Stuyvesant Town/Turtle Bay',
  'M07': 'Upper West Side', 'M08': 'Upper East Side', 'M09': 'Morningside/Hamilton Heights',
  'M10': 'Central Harlem', 'M11': 'East Harlem', 'M12': 'Washington Heights',
  'K01': 'Greenpoint/Williamsburg', 'K02': 'Fort Greene/Brooklyn Heights',
  'K03': 'Bedford-Stuyvesant', 'K04': 'Bushwick', 'K05': 'East New York',
  'K06': 'Park Slope/Red Hook', 'K07': 'Sunset Park', 'K08': 'Crown Heights',
  'K09': 'Crown Heights South', 'K10': 'Bay Ridge', 'K11': 'Bensonhurst',
  'K12': 'Borough Park', 'K13': 'Coney Island', 'K14': 'Flatbush/Midwood',
  'K15': 'Sheepshead Bay', 'K16': 'Brownsville', 'K17': 'East Flatbush',
  'K18': 'Canarsie/Flatlands',
  'X01': 'Mott Haven/Melrose', 'X02': 'Hunts Point/Longwood', 'X03': 'Morrisania/Crotona',
  'X04': 'Highbridge/Concourse', 'X05': 'Fordham/University Heights',
  'X06': 'Belmont/East Tremont', 'X07': 'Kingsbridge/Riverdale',
  'X08': 'Throgs Neck', 'X09': 'Soundview/Parkchester',
  'X10': 'Co-op City', 'X11': 'Pelham Parkway', 'X12': 'Williamsbridge/Baychester',
  'Q01': 'Astoria/Long Island City', 'Q02': 'Woodside/Sunnyside',
  'Q03': 'Jackson Heights', 'Q04': 'Elmhurst/Corona', 'Q05': 'Ridgewood/Glendale',
  'Q06': 'Forest Hills/Rego Park', 'Q07': 'Flushing', 'Q08': 'Hillcrest/Fresh Meadows',
  'Q09': 'Woodhaven/Ozone Park', 'Q10': 'Howard Beach/South Ozone Park',
  'Q11': 'Bayside/Little Neck', 'Q12': 'Jamaica/Hollis',
  'Q13': 'Queens Village', 'Q14': 'Rockaway',
  'R01': 'St. George/Stapleton', 'R02': 'South Beach', 'R03': 'Tottenville',
};

// ── State ──
let allProjects = [];
let recentCompletedProjects = [];
let hpdData = [];
let dobData = [];
let dobFilings = [];
let zapFilingsByMonth = [];
let zapDataThrough = null;

// ── Helpers ──

async function socrata(dataset, params = {}, retries = 1) {
  const url = new URL(`${API_BASE}/${dataset}.json`);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }
  const r = await fetch(url);
  // Socrata occasionally returns a transient 5xx; retry once after a short pause
  if (r.status >= 500 && retries > 0) {
    await new Promise(res => setTimeout(res, 1500));
    return socrata(dataset, params, retries - 1);
  }
  if (!r.ok) throw new Error(`Socrata ${r.status}: ${r.statusText}`);
  return r.json();
}

function formatNumber(n) {
  if (n == null || isNaN(n)) return '—';
  return Number(n).toLocaleString('en-US');
}

function daysBetween(a, b) {
  if (!a || !b) return null;
  const d1 = new Date(a);
  const d2 = new Date(b);
  if (isNaN(d1) || isNaN(d2)) return null;
  return Math.round((d2 - d1) / (1000 * 60 * 60 * 24));
}

function formatDate(d) {
  if (!d) return '—';
  // Parse plain YYYY-MM-DD as a local date; new Date('2026-10-14') is UTC
  // midnight, which displays as Oct 13 in US time zones.
  const m = typeof d === 'string' && d.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const dt = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(d);
  if (isNaN(dt)) return '—';
  return dt.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

function classifyMilestone(milestone) {
  if (!milestone) return 'Unknown';
  for (const [pattern, stage] of Object.entries(MILESTONE_STAGE_MAP)) {
    if (milestone.includes(pattern)) return stage;
  }
  return 'Other';
}

function isPostCharter(project) {
  const filed = project.app_filed_date || project.certified_referred;
  if (!filed) return false;
  return new Date(filed) >= CHARTER_EFFECTIVE;
}

function setLoading(containerId, loading = true) {
  const el = document.getElementById(containerId);
  if (!el) return;
  if (loading) {
    el.innerHTML = '<div class="loading"><div class="spinner"></div>Loading data...</div>';
  }
}

function getCdName(cd) {
  if (!cd) return '';
  // HPD uses "BK-01" format, ZAP uses "K01" — normalize both
  const normalized = normalizeCd(cd);
  return CD_NAMES[normalized] || cd;
}

function normalizeCd(cd) {
  if (!cd) return cd;
  // Convert HPD format "BK-01" → ZAP format "K01"
  const hpdMap = { 'MN': 'M', 'BK': 'K', 'QN': 'Q', 'BX': 'X', 'SI': 'R' };
  const match = cd.match(/^([A-Z]{2})-(\d+)$/);
  if (match) {
    const prefix = hpdMap[match[1]] || match[1];
    return prefix + match[2].padStart(2, '0');
  }
  return cd;
}

// ── ZAP Data Loading ──

// Only the fields the tracker uses, to keep the payload small
const ZAP_FIELDS = [
  'project_id', 'project_name', 'project_brief', 'project_status',
  'public_status', 'ulurp_non', 'actions', 'ulurp_numbers', 'ceqr_type',
  'ceqr_number', 'primary_applicant', 'applicant_type', 'borough',
  'community_district', 'current_milestone', 'current_milestone_date',
  'app_filed_date', 'noticed_date', 'certified_referred', 'approval_date',
  'completed_date', 'mih_flag',
];

const ZAP_DATE_FIELDS = [
  'current_milestone_date', 'app_filed_date', 'noticed_date',
  'certified_referred', 'approval_date', 'completed_date',
];

// Socrata returns "2026-10-14T00:00:00.000"; trim to "2026-10-14" so dates
// compare as strings and parse consistently (see formatDate).
function normalizeZapProject(p) {
  for (const f of ZAP_DATE_FIELDS) {
    if (p[f]) p[f] = p[f].split('T')[0];
  }
  // Some completed projects have no completed_date. Fall back to the approval
  // date, then the date of the final milestone, and flag it as inferred.
  if (p.project_status === 'Complete' && !p.completed_date) {
    const fallback = p.approval_date || p.current_milestone_date;
    if (fallback) {
      p.completed_date = fallback;
      p.completed_date_inferred = 'true';
    }
  }
  return p;
}

async function fetchZapData() {
  const $select = ZAP_FIELDS.join(',');
  const [active, completed, filingsByMonth, through] = await Promise.all([
    socrata(DATASETS.zap, {
      $select,
      $where: "project_status='Active'",
      $limit: 50000,
    }),
    // Include completed projects with no completed_date whose fallback date
    // (approval, then last milestone) is since 2020; see normalizeZapProject.
    socrata(DATASETS.zap, {
      $select,
      $where: "project_status='Complete' AND (" +
        "completed_date >= '2020-01-01' OR (completed_date IS NULL AND (" +
        "approval_date >= '2020-01-01' OR (approval_date IS NULL AND " +
        "current_milestone_date >= '2020-01-01'))))",
      $limit: 50000,
    }),
    // Filings per month by review type, all statuses (includes later-withdrawn)
    socrata(DATASETS.zap, {
      $select: 'date_extract_y(app_filed_date) as y, date_extract_m(app_filed_date) as m, ulurp_non, count(*) as n',
      $where: "app_filed_date >= '2023-01-01'",
      $group: 'y, m, ulurp_non',
      $limit: 5000,
    }),
    // The latest milestone in the dataset: how current the export actually is
    socrata(DATASETS.zap, { $select: 'max(current_milestone_date) as through' }),
  ]);
  return {
    active: active.map(normalizeZapProject),
    completed: completed.map(normalizeZapProject),
    filingsByMonth,
    dataThrough: through[0]?.through ? through[0].through.split('T')[0] : null,
    source: 'NYC Open Data (live)',
  };
}

// ── Data Fetching ──

async function fetchAllData() {
  setLoading('pipeline-chart');
  setLoading('filings-quarter-chart');
  setLoading('completions-quarter-chart');
  setLoading('timelines-stats');
  setLoading('production-chart');
  setLoading('permits-chart');
  setLoading('dob-filings-tbody');

  try {
    const [zapData, hpd, permits, individualFilings] = await Promise.all([
      fetchZapData(),
      socrata(DATASETS.hpdBuildings, {
        $select: [
          'date_extract_y(project_start_date) as year',
          'community_board',
          'borough',
          'sum(all_counted_units) as total_units',
          'sum(extremely_low_income_units) as eli_units',
          'sum(very_low_income_units) as vli_units',
          'sum(low_income_units) as li_units',
          'sum(moderate_income_units) as mod_units',
          'sum(middle_income_units) as mid_units',
          'count(*) as buildings',
        ].join(','),
        $group: 'date_extract_y(project_start_date),community_board,borough',
        $limit: 5000,
      }),
      // DOB NOW permits with dwelling units (since 2020) - aggregated
      socrata(DATASETS.dobNow, {
        $select: [
          "date_extract_y(filing_date) as year",
          "date_extract_m(filing_date) as month",
          "filing_status",
          "borough",
          "count(*) as filings",
        ].join(','),
        $where: "proposed_dwelling_units > '0' AND filing_date >= '2020-01-01'",
        $group: 'date_extract_y(filing_date),date_extract_m(filing_date),filing_status,borough',
        $limit: 5000,
      }),
      // DOB NOW individual filings - most recent 1000 residential projects
      socrata(DATASETS.dobNow, {
        $where: "proposed_dwelling_units > '0' AND filing_date >= '2023-01-01'",
        $order: 'filing_date DESC',
        $limit: 1000,
      }),
    ]);

    allProjects = zapData.active;
    recentCompletedProjects = zapData.completed;
    hpdData = hpd;
    dobData = permits;
    dobFilings = individualFilings;
    zapFilingsByMonth = zapData.filingsByMonth;
    zapDataThrough = zapData.dataThrough;

    console.log('Data loaded - dobFilings:', dobFilings.length, 'records');

    const now = new Date();
    const through = zapDataThrough ? `, data through ${formatDate(zapDataThrough)}` : '';
    document.getElementById('last-updated').textContent =
      `ZAP: ${zapData.source}${through} | HPD & DOB: live | Loaded ${now.toLocaleString('en-US')}`;

    renderAll();
  } catch (err) {
    console.error('Failed to fetch data:', err);
    document.getElementById('last-updated').textContent = `Error loading data: ${err.message}`;
  }
}

// ── Rendering ──

function renderAll() {
  renderPipeline();
  renderQuarterly();
  renderTimelines();
  renderProduction();
  renderPermits();
  renderDOBFilingsTable();
  renderCompletedProjects();
  renderProjectsTable();
}

// ── Pipeline ──

function renderPipeline() {
  const container = document.getElementById('pipeline-chart');

  // Group active projects by their detailed milestone stage
  const stageGroups = {};
  const orderedStages = [
    'Pre-Filing', 'Filed / Under Review', 'Pre-Certification',
    'Community Board', 'Borough President', 'Borough Board',
    'City Planning Commission', 'City Council', 'Mayor',
    'Final Letter Sent (closing out)', 'Completed since Nov 2025', 'Other',
  ];

  // Map pipeline stages to their coarser public_status phase
  const PHASE_MAP = {
    'Pre-Filing': 'Filed',
    'Filed / Under Review': 'Filed',
    'Pre-Certification': 'Noticed',
    'Community Board': 'In Public Review',
    'Borough President': 'In Public Review',
    'Borough Board': 'In Public Review',
    'City Planning Commission': 'In Public Review',
    'City Council': 'In Public Review',
    'Mayor': 'In Public Review',
    'Final Letter Sent (closing out)': 'Completed',
    'Completed since Nov 2025': 'Completed',
    'Other': 'Other',
  };

  const PHASE_COLORS = {
    'Filed': 'var(--phase-filed)',
    'Noticed': 'var(--phase-noticed)',
    'In Public Review': 'var(--phase-review)',
    'Completed': 'var(--phase-completed)',
    'Other': 'var(--text-muted)',
  };

  for (const stage of orderedStages) {
    stageGroups[stage] = [];
  }

  for (const p of allProjects) {
    const stage = classifyMilestone(p.current_milestone);
    if (!stageGroups[stage]) stageGroups[stage] = [];
    stageGroups[stage].push(p);
  }

  // Projects that finished review after the charter took effect. These are no longer
  // "Active" in ZAP, so they come from the completed list rather than allProjects.
  stageGroups['Completed since Nov 2025'] = recentCompletedProjects.filter(
    p => p.completed_date && new Date(p.completed_date) >= CHARTER_EFFECTIVE
  );

  // Find max for scaling
  const maxCount = Math.max(...Object.values(stageGroups).map(arr => arr.length), 1);

  let html = '';
  let currentPhase = null;
  for (const stage of orderedStages) {
    const projects = stageGroups[stage];
    if (projects.length === 0) continue;

    const phase = PHASE_MAP[stage];
    if (phase !== currentPhase) {
      if (currentPhase !== null) html += '</div>';
      currentPhase = phase;
      const color = PHASE_COLORS[phase] || 'var(--text-muted)';
      html += `
        <div class="pipeline-phase-group" style="border-left: 3px solid ${color}; padding-left: 0.75rem; margin-bottom: 1rem;">
          <div class="pipeline-phase-label" style="font-size: 0.7rem; font-weight: 600; color: ${color}; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 0.5rem;">${phase}</div>
      `;
    }

    const ulurpCount = projects.filter(p => p.ulurp_non === 'ULURP').length;
    const elurpCount = projects.filter(p => p.ulurp_non === 'ELURP').length;
    const nonUlurpCount = projects.filter(p => p.ulurp_non !== 'ULURP' && p.ulurp_non !== 'ELURP').length;

    const total = projects.length;
    const barWidth = Math.max((total / maxCount) * 100, 5);

    // Build segmented bar
    const ulurpPct = (ulurpCount / total) * barWidth;
    const elurpPct = (elurpCount / total) * barWidth;
    const nonUlurpPct = (nonUlurpCount / total) * barWidth;

    const elurpNote = elurpCount > 0 ? ` (${elurpCount} ELURP)` : '';

    html += `
      <div class="pipeline-bar-group">
        <div class="pipeline-label">
          <span>${stage}</span>
          <span>${total} project${total !== 1 ? 's' : ''}${elurpNote}</span>
        </div>
        <div class="pipeline-bar-row">
          ${ulurpCount > 0 ? `
            <div class="pipeline-bar ulurp" style="width: ${ulurpPct}%">
              ${ulurpCount > 2 ? ulurpCount : ''}
              <div class="pipeline-tooltip">${ulurpCount} ULURP project${ulurpCount !== 1 ? 's' : ''}</div>
            </div>
          ` : ''}
          ${elurpCount > 0 ? `
            <div class="pipeline-bar elurp" style="width: ${elurpPct}%">
              ${elurpCount}
              <div class="pipeline-tooltip">${elurpCount} ELURP project${elurpCount !== 1 ? 's' : ''} (Expedited Land Use Review)</div>
            </div>
          ` : ''}
          ${nonUlurpCount > 0 ? `
            <div class="pipeline-bar non-ulurp" style="width: ${nonUlurpPct}%">
              ${nonUlurpCount > 2 ? nonUlurpCount : ''}
              <div class="pipeline-tooltip">${nonUlurpCount} Non-ULURP project${nonUlurpCount !== 1 ? 's' : ''}</div>
            </div>
          ` : ''}
        </div>
      </div>
    `;
  }
  if (currentPhase !== null) html += '</div>';

  container.innerHTML = html || '<div class="loading">No active projects found</div>';

  // Explain the ELURP count, which is small because DCP only recently started tagging it
  const activeElurp = allProjects.filter(p => p.ulurp_non === 'ELURP').length;
  const doneElurp = stageGroups['Completed since Nov 2025'].filter(p => p.ulurp_non === 'ELURP').length;
  document.getElementById('elurp-note').textContent =
    `ELURP: ${activeElurp} active and ${doneElurp} completed. These are the only projects DCP has tagged as ELURP so far. ` +
    `Projects may also be using the new paths without being tagged, and the ZAP data only runs through ` +
    `${zapDataThrough ? formatDate(zapDataThrough) : 'the latest DCP export'}, so recently announced projects may be missing.`;
}

// ── Filings and Completions by Quarter ──

const REVIEW_TYPES = ['ELURP', 'ULURP', 'Non-ULURP']; // bottom-to-top stack order
const REVIEW_TYPE_CLASS = { ELURP: 'elurp', ULURP: 'ulurp', 'Non-ULURP': 'non-ulurp' };

function reviewType(ulurpNon) {
  return ulurpNon === 'ULURP' || ulurpNon === 'ELURP' ? ulurpNon : 'Non-ULURP';
}

// "2026-02-20" -> "2026 Q1", read from the string to avoid time zone shifts
function quarterOf(isoDate) {
  return `${isoDate.slice(0, 4)} Q${Math.floor((Number(isoDate.slice(5, 7)) - 1) / 3) + 1}`;
}

function niceStep(max) {
  for (const step of [5, 10, 20, 25, 50, 100]) {
    if (max / step <= 4) return step;
  }
  return 200;
}

function renderQuarterChart(containerId, title, quarters, counts, yMax, partialQuarter) {
  const container = document.getElementById(containerId);
  const step = niceStep(yMax);
  const top = Math.ceil(yMax / step) * step;

  let grid = '';
  for (let v = 0; v <= top; v += step) {
    grid += `<div class="qgrid" style="bottom:${(v / top) * 100}%"><span>${v}</span></div>`;
  }

  let cols = '';
  quarters.forEach((q, i) => {
    const c = counts[q] || { ELURP: 0, ULURP: 0, 'Non-ULURP': 0 };
    const total = REVIEW_TYPES.reduce((s, t) => s + c[t], 0);
    const partial = q === partialQuarter;
    // Segments listed top-to-bottom so ELURP sits on the baseline
    const segs = [...REVIEW_TYPES].reverse()
      .filter(t => c[t] > 0)
      .map(t => `<div class="qseg ${REVIEW_TYPE_CLASS[t]}" style="flex-grow:${c[t]}"></div>`)
      .join('');
    const tipSide = i >= quarters.length - 4 ? ' right' : '';
    cols += `
      <div class="qcol${partial ? ' partial' : ''}" tabindex="0"
           aria-label="${q}: ${total} total, ${c.ELURP} ELURP, ${c.ULURP} ULURP, ${c['Non-ULURP']} Non-ULURP${partial ? ' (partial quarter)' : ''}">
        ${c.ELURP > 0 ? `<div class="qlabel" style="bottom:calc(${(total / top) * 100}% + 2px)"><span class="qdot"></span>${c.ELURP}</div>` : ''}
        <div class="qstack" style="height:${(total / top) * 100}%">${segs}</div>
        <div class="pipeline-tooltip${tipSide}">
          <strong>${q}${partial ? ' (partial)' : ''}</strong>: ${total}<br>
          ELURP ${c.ELURP} · ULURP ${c.ULURP} · Non-ULURP ${c['Non-ULURP']}
        </div>
      </div>`;
  });

  // X axis: quarter numbers, with the year under each Q1
  const qLabels = quarters.map(q => `<span>${q.slice(5)}</span>`).join('');
  const yLabels = quarters.map(q => `<span>${q.endsWith('Q1') ? q.slice(0, 4) : ''}</span>`).join('');

  container.innerHTML = `
    <h4>${title}</h4>
    <div class="qchart" style="--cols:${quarters.length}">
      <div class="qplot">${grid}<div class="qcols">${cols}</div></div>
      <div class="qaxis">${qLabels}</div>
      <div class="qaxis years">${yLabels}</div>
    </div>`;
}

function renderQuarterly() {
  const empty = () => ({ ELURP: 0, ULURP: 0, 'Non-ULURP': 0 });
  const filed = {};
  const completed = {};

  for (const r of zapFilingsByMonth) {
    if (!r.y || !r.m) continue;
    const q = `${r.y} Q${Math.floor((Number(r.m) - 1) / 3) + 1}`;
    filed[q] = filed[q] || empty();
    filed[q][reviewType(r.ulurp_non)] += Number(r.n || 0);
  }
  for (const p of recentCompletedProjects) {
    if (!p.completed_date || p.completed_date < '2023-01-01') continue;
    if (zapDataThrough && p.completed_date > zapDataThrough) continue;
    const q = quarterOf(p.completed_date);
    completed[q] = completed[q] || empty();
    completed[q][reviewType(p.ulurp_non)]++;
  }

  // Quarters from 2023 Q1 through the quarter the data ends in
  const lastQ = zapDataThrough
    ? quarterOf(zapDataThrough)
    : [...Object.keys(filed), ...Object.keys(completed)].sort().pop();
  const quarters = [];
  for (let y = 2023; ; y++) {
    let done = false;
    for (let n = 1; n <= 4; n++) {
      const q = `${y} Q${n}`;
      quarters.push(q);
      if (q === lastQ) { done = true; break; }
    }
    if (done || y > 2100) break;
  }

  // The data's last quarter is partial unless the data runs to its final day
  let partialQuarter = null;
  if (zapDataThrough) {
    const [y, m, d] = zapDataThrough.split('-').map(Number);
    const quarterEnd = new Date(y, Math.floor((m - 1) / 3) * 3 + 3, 0).getDate();
    const isLastMonth = m % 3 === 0;
    if (!(isLastMonth && d === quarterEnd)) partialQuarter = lastQ;
  }

  const totals = q => [filed[q], completed[q]].map(c => c ? REVIEW_TYPES.reduce((s, t) => s + c[t], 0) : 0);
  const yMax = Math.max(1, ...quarters.flatMap(totals));

  renderQuarterChart('filings-quarter-chart', 'New applications filed', quarters, filed, yMax, partialQuarter);
  renderQuarterChart('completions-quarter-chart', 'Projects completing review', quarters, completed, yMax, partialQuarter);

  const sum = (obj, t) => quarters.reduce((s, q) => s + (obj[q]?.[t] || 0), 0);
  document.getElementById('quarter-note').textContent =
    `Since 2023: ${sum(filed, 'ELURP')} ELURP filings and ${sum(completed, 'ELURP')} ELURP completions. ` +
    (partialQuarter ? `${partialQuarter} is partial (faded): the data runs through ${formatDate(zapDataThrough)}. ` : '') +
    `Both charts share one scale.`;

  // Table view of the same numbers
  let rows = '';
  for (const q of [...quarters].reverse()) {
    const f = filed[q] || empty();
    const c = completed[q] || empty();
    const cells = o => REVIEW_TYPES.map(t => `<td>${o[t]}</td>`).join('') +
      `<td><strong>${REVIEW_TYPES.reduce((s, t) => s + o[t], 0)}</strong></td>`;
    rows += `<tr><td>${q}${q === partialQuarter ? ' (partial)' : ''}</td>${cells(f)}${cells(c)}</tr>`;
  }
  const head = REVIEW_TYPES.map(t => `<th>${t}</th>`).join('') + '<th>Total</th>';
  document.getElementById('quarter-table').innerHTML = `
    <table>
      <thead>
        <tr><th rowspan="2">Quarter</th><th colspan="4">Filed</th><th colspan="4">Completed review</th></tr>
        <tr>${head}${head}</tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>`;
}

// ── Timelines ──

function renderTimelines() {
  const container = document.getElementById('timelines-stats');
  const CHARTER_DATE = '2025-11-04';
  const MIN_TO_COMPARE = 10;

  const groups = {};
  for (const t of REVIEW_TYPES) groups[t] = { pre: [], post: [] };

  // Skip estimated completion dates so they don't skew the durations.
  // Split by completion date: splitting by filing date would leave only
  // post-charter projects that happened to finish quickly.
  for (const p of recentCompletedProjects) {
    if (!p.certified_referred || !p.completed_date || p.completed_date_inferred) continue;
    const days = daysBetween(p.certified_referred, p.completed_date);
    if (days == null || days < 0 || days > 2000) continue;
    groups[reviewType(p.ulurp_non)][p.completed_date >= CHARTER_DATE ? 'post' : 'pre'].push(days);
  }

  function median(arr) {
    if (arr.length === 0) return null;
    const sorted = [...arr].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  const CARDS = [
    { type: 'ULURP', label: 'ULURP (standard)', limit: 210 },
    { type: 'ELURP', label: 'ELURP (expedited — new)', limit: 90 },
    { type: 'Non-ULURP', label: 'Non-ULURP', limit: null },
  ];

  function statBlock(m, n, label, limit) {
    const fillClass = m <= limit ? 'ok' : m <= limit * 1.5 ? 'warning' : 'over';
    return `
      <div>
        <div class="stat-value">${m != null ? m + 'd' : '—'}</div>
        <div class="stat-label">${label} (n=${n})</div>
        ${limit && m != null ? `
          <div class="timeline-bar-container">
            <div class="timeline-bar-bg">
              <div class="timeline-bar-fill ${fillClass}" style="width:${Math.min((m / limit) * 100, 100)}%"></div>
            </div>
          </div>` : ''}
      </div>`;
  }

  container.innerHTML = CARDS.map(({ type, label, limit }) => {
    const { pre, post } = groups[type];
    const preM = median(pre);
    const postM = median(post);
    let change;
    if (pre.length === 0 && post.length === 0) {
      change = `<span style="color:var(--text-muted)">No completed projects with both a certification and completion date yet</span>`;
    } else if (pre.length === 0) {
      change = `<span style="color:var(--text-muted)">New path: nothing to compare against before Nov 2025</span>`;
    } else if (pre.length < MIN_TO_COMPARE || post.length < MIN_TO_COMPARE) {
      change = `<span style="color:var(--text-muted)">Too few projects to compare (need ${MIN_TO_COMPARE}+ in each period)</span>`;
    } else {
      const pct = Math.round(((postM - preM) / preM) * 100);
      change = pct === 0
        ? `<span style="color:var(--text-muted)">No change</span>`
        : `<span style="color:${pct < 0 ? 'var(--green)' : 'var(--red)'}">${pct < 0 ? '↓' : '↑'} ${Math.abs(pct)}% ${pct < 0 ? 'faster' : 'slower'}</span>`;
    }
    return `
      <div class="timeline-stat">
        <h4>${label}</h4>
        <div style="display:flex;gap:1.5rem;">
          ${statBlock(preM, pre.length, 'Finished 2020 – Nov 3, 2025', limit)}
          ${statBlock(postM, post.length, 'Finished since Nov 4, 2025', limit)}
        </div>
        <div style="font-size:0.75rem;margin-top:0.5rem;">${change}</div>
        <div style="font-size:0.7rem;color:var(--text-muted);margin-top:0.25rem;">
          ${limit ? `Statutory limit: ${limit} days` : 'No single statutory limit (covers many action types)'}
        </div>
      </div>`;
  }).join('');
}

// ── Housing Production ──

function renderProduction() {
  const chartContainer = document.getElementById('production-chart');
  const bottom12Container = document.getElementById('bottom-12');

  // Aggregate by year
  const yearTotals = {};
  const cdTotals = {};

  for (const r of hpdData) {
    const year = r.year;
    if (!year || Number(year) < 2014) continue;

    if (!yearTotals[year]) {
      yearTotals[year] = { total: 0, eli: 0, vli: 0, li: 0, mod: 0, mid: 0, buildings: 0 };
    }
    yearTotals[year].total += Number(r.total_units || 0);
    yearTotals[year].eli += Number(r.eli_units || 0);
    yearTotals[year].vli += Number(r.vli_units || 0);
    yearTotals[year].li += Number(r.li_units || 0);
    yearTotals[year].mod += Number(r.mod_units || 0);
    yearTotals[year].mid += Number(r.mid_units || 0);
    yearTotals[year].buildings += Number(r.buildings || 0);

    // Aggregate by community district (all years)
    const cd = normalizeCd(r.community_board);
    if (cd) {
      if (!cdTotals[cd]) cdTotals[cd] = { total: 0, borough: r.borough };
      cdTotals[cd].total += Number(r.total_units || 0);
    }
  }

  // Year chart
  const years = Object.keys(yearTotals).sort();
  const maxUnits = Math.max(...years.map(y => yearTotals[y].total), 1);

  let yearHtml = '<h4>Affordable Housing Units by Year (HPD)</h4>';
  yearHtml += '<div class="bar-chart">';
  for (const year of years) {
    const d = yearTotals[year];
    const pct = (d.total / maxUnits) * 100;
    const isPost = Number(year) >= 2026;
    const is2025 = year === '2025';
    const ytd = Number(year) === new Date().getFullYear() ? ' (year to date)' : '';
    yearHtml += `
      <div class="bar-row">
        <div class="bar-label">${year}</div>
        <div class="bar-track">
          <div class="bar-fill ${isPost ? 'green' : is2025 ? 'yellow' : 'blue'}" style="width:${pct}%">
            ${formatNumber(d.total)}${ytd}
          </div>
        </div>
      </div>
    `;
  }
  yearHtml += '</div>';
  yearHtml += '<div style="font-size:0.7rem;color:var(--text-muted);margin-top:0.5rem;">';
  yearHtml += '<span style="color:var(--accent)">■</span> Pre-charter &nbsp; ';
  yearHtml += '<span style="color:var(--yellow)">■</span> 2025 (transitional) &nbsp; ';
  yearHtml += '<span style="color:var(--green)">■</span> Post-charter';
  yearHtml += '</div>';
  chartContainer.innerHTML = yearHtml;

  // Bottom 12 producers since 2014 (the Q2 Fast Track districts)
  const bottom12 = Object.entries(cdTotals)
    .map(([cd, data]) => ({ cd, ...data, name: getCdName(cd) }))
    .sort((a, b) => a.total - b.total)
    .slice(0, 12);

  // Bottom 12 cards
  let b12Html = '<h4>Bottom 12 Community Districts — Eligible for Fast Track Rezoning (Q2)</h4>';
  b12Html += '<p style="font-size:0.8rem;color:var(--text-muted);margin-bottom:0.75rem;">These districts produced the fewest affordable units relative to their housing stock and qualify for the expedited rezoning pathway under the 2025 charter amendment.</p>';
  b12Html += '<div class="cd-grid">';
  for (const cd of bottom12) {
    b12Html += `
      <div class="cd-card">
        <div class="cd-name">${cd.cd} — ${cd.name}</div>
        <div class="cd-stat">${cd.borough}</div>
        <div class="cd-rate">${formatNumber(cd.total)} units</div>
        <div class="cd-stat">since 2014</div>
      </div>
    `;
  }
  b12Html += '</div>';
  bottom12Container.innerHTML = b12Html;
}

// ── Permits ──

function renderPermits() {
  const chartContainer = document.getElementById('permits-chart');

  // Aggregate permits by year
  const yearTotals = {};
  for (const r of dobData) {
    if (!r.year) continue;
    yearTotals[r.year] = (yearTotals[r.year] || 0) + Number(r.filings || 0);
  }

  const years = Object.keys(yearTotals).sort();
  const maxFilings = Math.max(...years.map(y => yearTotals[y]), 1);
  const thisYear = new Date().getFullYear();

  let yearHtml = '<h4>Residential Permit Filings by Year (DOB NOW)</h4>';
  yearHtml += '<div class="bar-chart">';
  for (const year of years) {
    const pct = (yearTotals[year] / maxFilings) * 100;
    const isPost = Number(year) >= 2026;
    const is2025 = year === '2025';
    const ytd = Number(year) === thisYear ? ' (year to date)' : '';
    yearHtml += `
      <div class="bar-row">
        <div class="bar-label">${year}</div>
        <div class="bar-track">
          <div class="bar-fill ${isPost ? 'green' : is2025 ? 'yellow' : 'blue'}" style="width:${pct}%">
            ${formatNumber(yearTotals[year])} filings${ytd}
          </div>
        </div>
      </div>
    `;
  }
  yearHtml += '</div>';
  chartContainer.innerHTML = yearHtml;
}

// ── DOB Individual Filings Table ──

function renderDOBFilingsTable() {
  const tbody = document.getElementById('dob-filings-tbody');
  const footer = document.getElementById('dob-filings-footer');

  console.log('renderDOBFilingsTable called, dobFilings.length:', dobFilings.length);

  const boroughFilter = document.getElementById('filter-dob-borough').value;
  const statusFilter = document.getElementById('filter-dob-status').value;
  const jobTypeFilter = document.getElementById('filter-dob-job-type').value;
  const dateFrom = document.getElementById('filter-dob-date-from').value;
  const dateTo = document.getElementById('filter-dob-date-to').value;

  let filtered = dobFilings.filter(f => {
    if (boroughFilter && f.borough !== boroughFilter) return false;
    if (statusFilter && f.filing_status !== statusFilter) return false;
    if (jobTypeFilter && f.job_type !== jobTypeFilter) return false;

    // Date range filtering
    if (dateFrom || dateTo) {
      const filingDate = f.filing_date ? f.filing_date.split('T')[0] : null; // Get just YYYY-MM-DD
      if (!filingDate) return false;

      if (dateFrom && filingDate < dateFrom) return false;
      if (dateTo && filingDate > dateTo) return false;
    }

    return true;
  });

  console.log('After filtering:', filtered.length, 'records');

  // Sort by filing date descending
  filtered.sort((a, b) => {
    const dateA = new Date(a.filing_date || 0);
    const dateB = new Date(b.filing_date || 0);
    return dateB - dateA;
  });

  // Check if any filters are active
  const hasFilters = boroughFilter || statusFilter || jobTypeFilter || dateFrom || dateTo;
  const totalFiltered = filtered.length;

  // Limit to 100 most recent if no filters are active
  if (!hasFilters && filtered.length > 100) {
    filtered = filtered.slice(0, 100);
  }

  const statusClass = (s) => {
    if (!s) return '';
    if (s.includes('Approved')) return 'completed';
    if (s.includes('Issued')) return 'in-review';
    if (s.includes('Review')) return 'noticed';
    return '';
  };

  let html = '';
  for (const f of filtered) {
    const address = `${f.house_no || ''} ${f.street_name || ''}`.trim();
    const existingUnits = Number(f.existing_dwelling_units || 0);
    const proposedUnits = Number(f.proposed_dwelling_units || 0);
    const unitChange = proposedUnits - existingUnits;
    const unitDisplay = existingUnits === proposedUnits
      ? `${proposedUnits} units`
      : `${existingUnits} → ${proposedUnits} (+${unitChange})`;

    const cost = f.initial_cost ? '$' + formatNumber(f.initial_cost) : '—';
    const cd = f.commmunity_board || '—';

    // DOB BIS link (if available)
    const jobNumber = f.job_filing_number || '';
    const dobLink = jobNumber
      ? `https://a810-bisweb.nyc.gov/bisweb/JobsQueryByNumberServlet?passjobnumber=${jobNumber}`
      : '#';

    html += `
      <tr>
        <td>
          <div class="project-name">
            ${dobLink !== '#' ? `<a href="${dobLink}" target="_blank">${address || jobNumber}</a>` : address || jobNumber}
          </div>
          <div class="project-brief" style="font-size:0.7rem;">${f.bin ? 'BIN: ' + f.bin : ''}</div>
        </td>
        <td>${f.borough || '—'}<br><small>CD ${cd}</small></td>
        <td style="font-family:var(--font-mono);font-size:0.85rem;">${unitDisplay}</td>
        <td>${f.job_type || '—'}</td>
        <td><span class="badge ${statusClass(f.filing_status)}">${f.filing_status || '—'}</span></td>
        <td style="font-size:0.75rem;font-family:var(--font-mono);">${formatDate(f.filing_date)}</td>
        <td style="font-size:0.75rem;">${cost}</td>
      </tr>
    `;
  }

  tbody.innerHTML = html || '<tr><td colspan="7" style="text-align:center;padding:2rem;">No permit filings match filters</td></tr>';

  // Footer message
  if (!hasFilters) {
    footer.textContent = `Showing 100 most recent of ${dobFilings.length} residential permit filings (use filters to see more)`;
  } else {
    footer.textContent = `Showing ${filtered.length} of ${totalFiltered} filtered permit filings (${dobFilings.length} total)`;
  }
}

// ── Projects Table ──

function renderProjectsTable() {
  const tbody = document.getElementById('projects-tbody');
  const footer = document.getElementById('table-footer');

  const boroughFilter = document.getElementById('filter-borough').value;
  const statusFilter = document.getElementById('filter-status').value;
  const ulurpFilter = document.getElementById('filter-ulurp').value;

  let filtered = allProjects.filter(p => {
    if (boroughFilter && p.borough !== boroughFilter) return false;
    if (statusFilter && p.public_status !== statusFilter) return false;
    if (ulurpFilter && p.ulurp_non !== ulurpFilter) return false;
    return true;
  });

  // Sort: in public review first, then by filed date descending
  filtered.sort((a, b) => {
    const stageA = STAGE_ORDER.indexOf(a.public_status);
    const stageB = STAGE_ORDER.indexOf(b.public_status);
    if (stageA !== stageB) return stageA - stageB;
    const dateA = new Date(b.app_filed_date || 0);
    const dateB = new Date(a.app_filed_date || 0);
    return dateA - dateB;
  });

  const statusClass = (s) => {
    if (!s) return '';
    if (s === 'Filed') return 'filed';
    if (s === 'Noticed') return 'noticed';
    if (s === 'In Public Review') return 'in-review';
    if (s === 'Completed') return 'completed';
    return '';
  };

  let html = '';
  for (const p of filtered) {
    const zapUrl = `https://zap.planning.nyc.gov/projects/${p.project_id}`;
    const post = isPostCharter(p);

    html += `
      <tr>
        <td>
          <div class="project-name">
            <a href="${zapUrl}" target="_blank">${p.project_name || p.project_id}</a>
            ${post ? '<span style="color:var(--green);font-size:0.7rem;margin-left:0.3rem;">POST-CHARTER</span>' : ''}
          </div>
          <div class="project-brief">${p.project_brief || ''}</div>
        </td>
        <td>${p.borough || '—'}<br><small>${p.community_district || ''} ${getCdName(p.community_district)}</small></td>
        <td><span class="badge ${p.ulurp_non === 'ULURP' ? 'ulurp' : p.ulurp_non === 'ELURP' ? 'elurp' : 'non-ulurp'}">${p.ulurp_non || '—'}</span></td>
        <td><span class="badge ${statusClass(p.public_status)}">${p.public_status || '—'}</span></td>
        <td style="font-size:0.75rem;max-width:180px;">${p.current_milestone || '—'}</td>
        <td style="font-size:0.75rem;font-family:var(--font-mono);">${formatDate(p.app_filed_date)}</td>
        <td style="font-size:0.75rem;">${p.actions || '—'}</td>
      </tr>
    `;
  }

  tbody.innerHTML = html || '<tr><td colspan="7" style="text-align:center;padding:2rem;">No projects match filters</td></tr>';
  footer.textContent = `Showing ${filtered.length} of ${allProjects.length} active projects`;
}

// ── Completed Projects ──

function renderCompletedProjects() {
  const tbody = document.getElementById('completed-tbody');
  const footer = document.getElementById('completed-footer');

  // Table of completed projects sorted by completion date
  const sorted = [...recentCompletedProjects]
    .filter(p => p.completed_date)
    .sort((a, b) => new Date(b.completed_date) - new Date(a.completed_date))
    .slice(0, 100);

  let html = '';
  for (const p of sorted) {
    const days = daysBetween(p.certified_referred, p.completed_date);
    const post = isPostCharter(p);
    const zapUrl = `https://zap.planning.nyc.gov/projects/${p.project_id}`;
    const durationColor = days != null
      ? (days <= 210 ? 'var(--green)' : days <= 365 ? 'var(--yellow)' : 'var(--red)')
      : 'var(--text-muted)';

    html += `
      <tr>
        <td>
          <div class="project-name"><a href="${zapUrl}" target="_blank">${p.project_name || p.project_id}</a></div>
          <div class="project-brief">${p.project_brief || ''}</div>
        </td>
        <td>${p.borough || '—'}<br><small>${p.community_district || ''}</small></td>
        <td><span class="badge ${p.ulurp_non === 'ULURP' ? 'ulurp' : p.ulurp_non === 'ELURP' ? 'elurp' : 'non-ulurp'}">${p.ulurp_non || '—'}</span></td>
        <td style="font-size:0.75rem;font-family:var(--font-mono);">${formatDate(p.certified_referred)}</td>
        <td style="font-size:0.75rem;font-family:var(--font-mono);"${p.completed_date_inferred ? ' title="No completion date in the data; using approval or last milestone date"' : ''}>${p.completed_date_inferred ? '~' : ''}${formatDate(p.completed_date)}</td>
        <td style="font-family:var(--font-mono);font-weight:600;color:${durationColor};">${days != null ? days + 'd' : '—'}</td>
        <td>${p.mih_flag === 'true' ? '<span class="badge mih-yes" title="Mandatory Inclusionary Housing">MIH</span>' : ''}</td>
        <td style="font-size:0.75rem;">${post
          ? '<span style="color:var(--green);font-weight:600;">Post-Charter</span>'
          : '<span style="color:var(--text-muted);">Pre-Charter</span>'}</td>
      </tr>
    `;
  }

  tbody.innerHTML = html || '<tr><td colspan="8" style="text-align:center;padding:2rem;">No completed projects found</td></tr>';
  footer.textContent = `Showing ${sorted.length} most recent of ${recentCompletedProjects.length} completed projects (since 2020). Duration color: green (<=210d), yellow (<=365d), red (>365d). ~ = estimated completion date.`;
}

// ── Nav highlighting ──

function setupNav() {
  const sections = document.querySelectorAll('.section');
  const dividers = document.querySelectorAll('[id^="permits-construction"]');
  const navLinks = document.querySelectorAll('nav a');

  // Observe both sections and part dividers
  const observables = [...sections, ...dividers];

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          navLinks.forEach(l => l.classList.remove('active'));
          const link = document.querySelector(`nav a[href="#${entry.target.id}"]`);
          if (link) {
            link.classList.add('active');
            // If this is a child link, also highlight its parent
            const parentGroup = link.getAttribute('data-parent');
            if (parentGroup && link.classList.contains('nav-child')) {
              const parentLink = document.querySelector(`nav a.nav-parent[data-parent="${parentGroup}"]`);
              if (parentLink) parentLink.classList.add('active');
            }
          }
        }
      }
    },
    { rootMargin: '-20% 0px -70% 0px' }
  );

  observables.forEach(s => observer.observe(s));

  // Smooth scroll
  navLinks.forEach(link => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      const target = document.querySelector(link.getAttribute('href'));
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
}

// ── Filters ──

function setupFilters() {
  const projectFilterEls = [
    document.getElementById('filter-borough'),
    document.getElementById('filter-status'),
    document.getElementById('filter-ulurp'),
  ];

  for (const el of projectFilterEls) {
    el.addEventListener('change', () => renderProjectsTable());
  }

  const dobFilterEls = [
    document.getElementById('filter-dob-borough'),
    document.getElementById('filter-dob-status'),
    document.getElementById('filter-dob-job-type'),
    document.getElementById('filter-dob-date-from'),
    document.getElementById('filter-dob-date-to'),
  ];

  for (const el of dobFilterEls) {
    el.addEventListener('change', () => renderDOBFilingsTable());
  }
}

// ── Collapsible Sections ──

function setupCollapsible() {
  const headers = document.querySelectorAll('.collapsible-header');

  for (const header of headers) {
    header.addEventListener('click', () => {
      const targetId = header.getAttribute('data-target');
      const content = document.getElementById(targetId);
      const isExpanded = header.getAttribute('data-expanded') === 'true';

      if (isExpanded) {
        // Collapse
        content.classList.add('collapsed');
        header.setAttribute('data-expanded', 'false');
      } else {
        // Expand
        content.classList.remove('collapsed');
        header.setAttribute('data-expanded', 'true');
      }
    });
  }
}

// ── Init ──

document.addEventListener('DOMContentLoaded', () => {
  setupNav();
  setupFilters();
  setupCollapsible();
  fetchAllData();
});
