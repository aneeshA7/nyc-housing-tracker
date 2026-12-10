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

// ── Helpers ──

function socrata(dataset, params = {}) {
  const url = new URL(`${API_BASE}/${dataset}.json`);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }
  return fetch(url).then(r => {
    if (!r.ok) throw new Error(`Socrata ${r.status}: ${r.statusText}`);
    return r.json();
  });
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
  const dt = new Date(d);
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

// Socrata returns "2026-10-14T00:00:00.000" (parsed as local time); trim to
// "2026-10-14" (parsed as UTC) so date math and display stay consistent.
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
  const [active, completed] = await Promise.all([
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
  ]);
  return {
    active: active.map(normalizeZapProject),
    completed: completed.map(normalizeZapProject),
    source: 'NYC Open Data (live)',
  };
}

// ── Data Fetching ──

async function fetchAllData() {
  setLoading('pipeline-chart');
  setLoading('timelines-chart');
  setLoading('production-chart');
  setLoading('cd-chart');
  setLoading('permits-chart');
  setLoading('permits-status-chart');
  setLoading('throughput-chart');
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

    console.log('Data loaded - dobFilings:', dobFilings.length, 'records');

    const now = new Date();
    document.getElementById('last-updated').textContent =
      `ZAP: ${zapData.source} | HPD & DOB: live | ${now.toLocaleString('en-US')}`;

    renderAll();
  } catch (err) {
    console.error('Failed to fetch data:', err);
    document.getElementById('last-updated').textContent = `Error loading data: ${err.message}`;
  }
}

// ── Rendering ──

function renderAll() {
  renderPipeline();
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
    `Projects may also be using the new paths without being tagged, and this snapshot only runs through the date shown at the top.`;
}

// ── Timelines ──

function renderTimelines() {
  const chartContainer = document.getElementById('timelines-chart');
  const statsContainer = document.getElementById('timelines-stats');

  // Analyze completed projects: time from certified/referred to completion
  // Split into pre-charter and post-charter
  const preCharter = [];
  const postCharter = [];

  // Skip estimated completion dates so they don't skew the duration stats
  const allCompleted = recentCompletedProjects.filter(
    p => p.certified_referred && p.completed_date && !p.completed_date_inferred
  );

  for (const p of allCompleted) {
    const days = daysBetween(p.certified_referred, p.completed_date);
    if (days == null || days < 0 || days > 2000) continue;

    const entry = { ...p, durationDays: days };
    if (isPostCharter(p)) {
      postCharter.push(entry);
    } else {
      preCharter.push(entry);
    }
  }

  // Stage-level duration analysis for projects with enough date milestones
  const filedToNoticed = [];
  const noticedToCert = [];
  const certToComplete = [];

  for (const p of allCompleted) {
    if (p.app_filed_date && p.noticed_date) {
      const d = daysBetween(p.app_filed_date, p.noticed_date);
      if (d != null && d >= 0 && d < 3000) filedToNoticed.push({ days: d, post: isPostCharter(p) });
    }
    if (p.noticed_date && p.certified_referred) {
      const d = daysBetween(p.noticed_date, p.certified_referred);
      if (d != null && d >= 0 && d < 3000) noticedToCert.push({ days: d, post: isPostCharter(p) });
    }
    if (p.certified_referred && p.completed_date) {
      const d = daysBetween(p.certified_referred, p.completed_date);
      if (d != null && d >= 0 && d < 2000) certToComplete.push({ days: d, post: isPostCharter(p) });
    }
  }

  function median(arr) {
    if (arr.length === 0) return null;
    const sorted = [...arr].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function avg(arr) {
    if (arr.length === 0) return null;
    return Math.round(arr.reduce((s, v) => s + v, 0) / arr.length);
  }

  const preDays = preCharter.map(p => p.durationDays);
  const postDays = postCharter.map(p => p.durationDays);

  const preMedian = median(preDays);
  const postMedian = median(postDays);
  const preAvg = avg(preDays);
  const postAvg = avg(postDays);

  // Render duration histogram (simplified as ranges)
  const ranges = [
    { label: '< 3 mo', max: 90 },
    { label: '3–6 mo', max: 180 },
    { label: '6–9 mo', max: 270 },
    { label: '9–12 mo', max: 365 },
    { label: '1–2 yr', max: 730 },
    { label: '2+ yr', max: Infinity },
  ];

  function bucketize(projects) {
    return ranges.map(r => {
      const prev = ranges[ranges.indexOf(r) - 1];
      const min = prev ? prev.max : 0;
      return projects.filter(p => p.durationDays >= min && p.durationDays < r.max).length;
    });
  }

  const preBuckets = bucketize(preCharter);
  const postBuckets = bucketize(postCharter);
  const maxBucket = Math.max(...preBuckets, ...postBuckets, 1);

  let chartHtml = '<h4>Time from Certification to Completion (completed projects since 2020)</h4>';
  chartHtml += '<div style="display:flex;gap:0.75rem;margin-bottom:1rem;font-size:0.8rem;">';
  chartHtml += '<span><span class="legend-dot" style="display:inline-block;width:10px;height:10px;border-radius:2px;background:var(--accent);vertical-align:middle;"></span> Pre-Nov 2025</span>';
  chartHtml += '<span><span class="legend-dot" style="display:inline-block;width:10px;height:10px;border-radius:2px;background:var(--green);vertical-align:middle;"></span> Post-Nov 2025</span>';
  chartHtml += '</div>';

  for (let i = 0; i < ranges.length; i++) {
    const preW = (preBuckets[i] / maxBucket) * 100;
    const postW = (postBuckets[i] / maxBucket) * 100;
    chartHtml += `
      <div style="margin-bottom:0.5rem;">
        <div class="bar-label" style="margin-bottom:0.15rem;text-align:left;">${ranges[i].label}</div>
        <div style="display:flex;gap:2px;">
          <div class="bar-track" style="flex:1;">
            <div class="bar-fill blue" style="width:${preW}%">${preBuckets[i] > 0 ? preBuckets[i] : ''}</div>
          </div>
          <div class="bar-track" style="flex:1;">
            <div class="bar-fill green" style="width:${postW}%">${postBuckets[i] > 0 ? postBuckets[i] : ''}</div>
          </div>
        </div>
      </div>
    `;
  }

  chartContainer.innerHTML = chartHtml;

  // Stage-level stats
  function stageStats(data, label, statutoryDays) {
    const preDays = data.filter(d => !d.post).map(d => d.days);
    const postDays = data.filter(d => d.post).map(d => d.days);
    const preM = median(preDays);
    const postM = median(postDays);
    const pct = (preM && postM && preM > 0) ? Math.round(((preM - postM) / preM) * 100) : null;
    const fillPct = preM ? Math.min((preM / statutoryDays) * 100, 150) : 0;
    const fillPctPost = postM ? Math.min((postM / statutoryDays) * 100, 150) : 0;
    const fillClass = (m) => m <= statutoryDays ? 'ok' : m <= statutoryDays * 1.5 ? 'warning' : 'over';

    return `
      <div class="timeline-stat">
        <h4>${label}</h4>
        <div style="display:flex;gap:1.5rem;">
          <div>
            <div class="stat-value">${preM != null ? preM + 'd' : '—'}</div>
            <div class="stat-label">Pre-Nov 2025 median (n=${preDays.length})</div>
            <div class="timeline-bar-container">
              <div class="timeline-bar-bg">
                <div class="timeline-bar-fill ${fillClass(preM || 0)}" style="width:${Math.min(fillPct, 100)}%"></div>
              </div>
            </div>
          </div>
          <div>
            <div class="stat-value" style="color:var(--green)">${postM != null ? postM + 'd' : '—'}</div>
            <div class="stat-label">Post-Nov 2025 median (n=${postDays.length})</div>
            <div class="timeline-bar-container">
              <div class="timeline-bar-bg">
                <div class="timeline-bar-fill ${fillClass(postM || 0)}" style="width:${Math.min(fillPctPost, 100)}%"></div>
              </div>
            </div>
          </div>
        </div>
        ${pct != null ? `<div style="font-size:0.75rem;color:${pct > 0 ? 'var(--green)' : 'var(--red)'};margin-top:0.5rem;">${pct > 0 ? '↓' : '↑'} ${Math.abs(pct)}% change</div>` : ''}
        <div style="font-size:0.7rem;color:var(--text-muted);margin-top:0.25rem;">Statutory limit: ${statutoryDays} days</div>
      </div>
    `;
  }

  statsContainer.innerHTML = `
    ${stageStats(certToComplete, 'Certification → Completion', 210)}
    ${stageStats(filedToNoticed, 'Filed → Noticed', 365)}
    ${stageStats(noticedToCert, 'Noticed → Certified', 180)}
    <div class="timeline-stat">
      <h4>Overall (Certification → Completion)</h4>
      <div style="display:flex;gap:1.5rem;">
        <div>
          <div class="stat-value">${preMedian != null ? preMedian + 'd' : '—'}</div>
          <div class="stat-label">Pre-Nov 2025 median (n=${preCharter.length})</div>
        </div>
        <div>
          <div class="stat-value" style="color:var(--green)">${postMedian != null ? postMedian + 'd' : '—'}</div>
          <div class="stat-label">Post-Nov 2025 median (n=${postCharter.length})</div>
        </div>
      </div>
      <div style="font-size:0.7rem;color:var(--text-muted);margin-top:0.5rem;">
        Pre avg: ${preAvg ?? '—'}d &middot; Post avg: ${postAvg ?? '—'}d
      </div>
    </div>
  `;
}

// ── Housing Production ──

function renderProduction() {
  const chartContainer = document.getElementById('production-chart');
  const cdContainer = document.getElementById('cd-chart');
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
    yearHtml += `
      <div class="bar-row">
        <div class="bar-label">${year}</div>
        <div class="bar-track">
          <div class="bar-fill ${isPost ? 'green' : is2025 ? 'yellow' : 'blue'}" style="width:${pct}%">
            ${formatNumber(d.total)}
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

  // Community district chart — show top & bottom producers
  const cdEntries = Object.entries(cdTotals)
    .map(([cd, data]) => ({ cd, ...data, name: getCdName(cd) }))
    .sort((a, b) => a.total - b.total);

  const bottom12 = cdEntries.slice(0, 12);
  const top10 = cdEntries.slice(-10).reverse();

  const maxCd = top10.length > 0 ? top10[0].total : 1;

  let cdHtml = '<h4>Top 10 Community Districts by Affordable Units (since 2014)</h4>';
  cdHtml += '<div class="bar-chart">';
  for (const cd of top10) {
    const pct = (cd.total / maxCd) * 100;
    cdHtml += `
      <div class="bar-row">
        <div class="bar-label" title="${cd.name}">${cd.cd}</div>
        <div class="bar-track">
          <div class="bar-fill purple" style="width:${pct}%">${formatNumber(cd.total)}</div>
        </div>
      </div>
    `;
  }
  cdHtml += '</div>';
  cdContainer.innerHTML = cdHtml;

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
  const statusContainer = document.getElementById('permits-status-chart');

  // Aggregate permits by year
  const yearTotals = {};
  const statusTotals = {};

  for (const r of dobData) {
    const year = r.year;
    if (!year) continue;

    if (!yearTotals[year]) yearTotals[year] = { filings: 0 };
    yearTotals[year].filings += Number(r.filings || 0);

    const status = r.filing_status;
    if (status) {
      if (!statusTotals[status]) statusTotals[status] = { filings: 0 };
      statusTotals[status].filings += Number(r.filings || 0);
    }
  }

  // Year chart
  const years = Object.keys(yearTotals).sort();
  const maxFilings = Math.max(...years.map(y => yearTotals[y].filings), 1);

  let yearHtml = '<h4>Residential Permit Filings by Year (DOB NOW)</h4>';
  yearHtml += '<div class="bar-chart">';
  for (const year of years) {
    const d = yearTotals[year];
    const pct = (d.filings / maxFilings) * 100;
    const isPost = Number(year) >= 2026;
    const is2025 = year === '2025';
    yearHtml += `
      <div class="bar-row">
        <div class="bar-label">${year}</div>
        <div class="bar-track">
          <div class="bar-fill ${isPost ? 'green' : is2025 ? 'yellow' : 'blue'}" style="width:${pct}%">
            ${formatNumber(d.filings)} filings
          </div>
        </div>
      </div>
    `;
  }
  yearHtml += '</div>';
  chartContainer.innerHTML = yearHtml;

  // Status chart — top statuses
  const topStatuses = Object.entries(statusTotals)
    .sort((a, b) => b[1].filings - a[1].filings)
    .slice(0, 8);

  const maxStatus = topStatuses.length > 0 ? topStatuses[0][1].filings : 1;

  const statusColors = {
    'Approved': 'green',
    'Permit Entire': 'blue',
    'Permit Issued': 'blue',
    'LOC Issued': 'purple',
    'CO Issued': 'green',
    'Objections': 'orange',
    'Plan Examiner Review': 'yellow',
    'Filing Withdrawn': 'muted',
  };

  let statusHtml = '<h4>Residential Permits by Status (since 2020)</h4>';
  statusHtml += '<div class="bar-chart">';
  for (const [status, data] of topStatuses) {
    const pct = (data.filings / maxStatus) * 100;
    const color = statusColors[status] || 'blue';
    statusHtml += `
      <div class="bar-row">
        <div class="bar-label" style="min-width:130px;font-family:var(--font);font-size:0.75rem;">${status}</div>
        <div class="bar-track">
          <div class="bar-fill ${color}" style="width:${pct}%">${formatNumber(data.filings)}</div>
        </div>
      </div>
    `;
  }
  statusHtml += '</div>';
  statusContainer.innerHTML = statusHtml;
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
  const throughputContainer = document.getElementById('throughput-chart');
  const tbody = document.getElementById('completed-tbody');
  const footer = document.getElementById('completed-footer');

  // Build quarterly throughput chart
  const quarterCounts = {};
  for (const p of recentCompletedProjects) {
    if (!p.completed_date) continue;
    const d = new Date(p.completed_date);
    const q = `${d.getFullYear()} Q${Math.floor(d.getMonth() / 3) + 1}`;
    if (!quarterCounts[q]) quarterCounts[q] = { total: 0, ulurp: 0, mih: 0 };
    quarterCounts[q].total++;
    if (p.ulurp_non === 'ULURP') quarterCounts[q].ulurp++;
    if (p.mih_flag === 'true') quarterCounts[q].mih++;
  }

  const quarters = Object.keys(quarterCounts).sort();
  const maxQ = Math.max(...quarters.map(q => quarterCounts[q].total), 1);

  let qHtml = '<h4>Projects Completing Review by Quarter</h4>';
  qHtml += '<div style="display:flex;gap:0.75rem;margin-bottom:0.75rem;font-size:0.8rem;">';
  qHtml += '<span><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:var(--accent);vertical-align:middle;"></span> ULURP</span>';
  qHtml += '<span><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:var(--text-muted);vertical-align:middle;"></span> Non-ULURP</span>';
  qHtml += '<span style="color:var(--green);">| Post-charter quarters highlighted</span>';
  qHtml += '</div>';
  qHtml += '<div class="bar-chart">';
  for (const q of quarters) {
    const d = quarterCounts[q];
    const pct = (d.total / maxQ) * 100;
    const isPost = q >= '2025 Q4';
    const ulurpPct = (d.ulurp / d.total) * pct;
    const nonUlurpPct = pct - ulurpPct;
    qHtml += `
      <div class="bar-row">
        <div class="bar-label" style="min-width:60px;${isPost ? 'color:var(--green);font-weight:600;' : ''}">${q}</div>
        <div class="bar-track">
          <div style="display:flex;height:100%;">
            <div class="bar-fill blue" style="width:${ulurpPct}%;border-radius:4px 0 0 4px;"></div>
            <div class="bar-fill muted" style="width:${nonUlurpPct}%;border-radius:0 4px 4px 0;">${d.total}</div>
          </div>
        </div>
      </div>
    `;
  }
  qHtml += '</div>';
  throughputContainer.innerHTML = qHtml;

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
