# Data Sources — What the Tracker Actually Uses

Two data families:
1. **DCP monthly CSV** (primary for ZAP) — converted to JSON, served locally
2. **NYC Open Data / Socrata SODA API** — live for HPD & DOB, fallback for ZAP

**Socrata pattern:** `https://data.cityofnewyork.us/resource/{DATASET_ID}.json`
**Socrata query language:** SoQL (SQL-like, passed as URL params)

---

## 1. DCP ZAP CSV (Primary — Land Use Applications)

- **Download page:** https://www.nyc.gov/content/planning/pages/resources/datasets/zoning-application-portal
- **Direct URL pattern:** `https://s-media.nyc.gov/agencies/dcp/assets/files/zip/data-tools/bytes/zap/zapprojects_{YYYYMMDD}csv.zip`
- **Update frequency:** Monthly
- **Coverage:** ~33,000 projects since the 1970s, including ELURP
- **Frontend:** https://zap.planning.nyc.gov/projects

### How we use it
1. Download the CSV zip from DCP
2. Unzip to `data/zap_projects.csv`
3. Run `python3 convert_csv.py` → produces `src/zap_projects.json`
4. The tracker loads this JSON as primary data source

### Why not just Socrata?
The Socrata dataset (`hgx4-8ukb`) was last updated Nov 2025 and
doesn't include ELURP projects. The DCP CSV is updated monthly
and has the `ulurp_non` field with "ELURP" values. DCP is aware
the Socrata version is stale and is working on syncing it.

### Key fields (same names as Socrata)
| Field | Description |
|---|---|
| `project_id` | e.g. "2026X0362" |
| `project_name` | Human-readable name |
| `project_brief` | Full description |
| `project_status` | Active, Complete, Withdrawn, etc. |
| `public_status` | Filed, Noticed, In Public Review, Completed |
| `ulurp_non` | **"ULURP", "ELURP", or "Non-ULURP"** |
| `current_milestone` | Detailed stage e.g. "PP - Community Board Referral" |
| `mih_flag` | True/False (normalized to lowercase in converter) |
| `app_filed_date` | Application filed date |
| `certified_referred` | Certified/referred into review |
| `completed_date` | Project completed date |
| `community_district` | e.g. "X01" |

## 1b. ZAP Socrata Dataset (Fallback)

- **Dataset ID:** `hgx4-8ukb`
- **Portal:** https://data.cityofnewyork.us/d/hgx4-8ukb
- **Coverage:** ~30,000 projects since the late 1970s

### What we use it for
- **Review Pipeline** — active projects by milestone stage
- **Review Timelines** — pre/post-charter duration comparison
- **Completed Projects** — quarterly throughput, historical durations
- **Active Projects table** — filterable list with ZAP links

### Key fields
| Field | Type | Description |
|---|---|---|
| `project_id` | text | e.g. "2026K0149" |
| `project_name` | text | Human-readable name |
| `project_brief` | text | Full description |
| `project_status` | text | Active, Complete, Withdrawn, etc. |
| `public_status` | text | Filed, Noticed, In Public Review, Completed |
| `ulurp_non` | text | "ULURP" or "Non-ULURP" |
| `current_milestone` | text | Detailed stage e.g. "EAS - Community Board Referral" |
| `current_milestone_date` | date | When milestone was reached |
| `app_filed_date` | date | Application filed |
| `noticed_date` | date | Project noticed |
| `certified_referred` | date | Certified/referred into ULURP |
| `completed_date` | date | Project completed |
| `community_district` | text | e.g. "K14" (borough letter + number) |
| `borough` | text | Full name |
| `mih_flag` | text | "true"/"false" — Mandatory Inclusionary Housing |
| `actions` | text | Action types e.g. "ZM; ZR" |

### Notes
- Does NOT yet distinguish ELURP from ULURP (new pathways too recent)
- BSA Zoning Action projects (Q2 Pathway A) won't appear here — they
  go through BSA, not DCP. Would need a separate BSA data feed.
- Milestone strings follow pattern `"{action_code} - {stage_name}"`
  which we parse with substring matching.

---

## 2. HPD Affordable Housing Production by Building

- **Dataset ID:** `hg8x-zxpr`
- **Portal:** https://data.cityofnewyork.us/d/hg8x-zxpr
- **Source agency:** Housing Preservation & Development (HPD)
- **Coverage:** Projects starting Jan 1, 2014 to present

### What we use it for
- **Affordable Housing Production** — units by year chart
- **Community District ranking** — top 10 and bottom 12
- **KPI** — current year affordable units count

### Key fields
| Field | Type | Description |
|---|---|---|
| `project_start_date` | date | Used for year aggregation |
| `community_board` | text | Format: "BK-18" (differs from ZAP's "K18") |
| `borough` | text | Full name |
| `all_counted_units` | number | Total affordable units in building |
| `extremely_low_income_units` | number | ELI units |
| `very_low_income_units` | number | VLI units |
| `low_income_units` | number | LI units |
| `moderate_income_units` | number | Moderate income |
| `middle_income_units` | number | Middle income |

### Notes
- Community board format (`BK-18`) differs from ZAP (`K18`). The app
  normalizes using: `{MN→M, BK→K, QN→Q, BX→X, SI→R}-{num} → {letter}{num}`
- Bottom-12 calculation uses raw unit totals. The actual charter formula
  is (affordable units created in 5 years) / (total dwelling units at
  start of period) — would need census housing stock data for precision.

---

## 3. DOB NOW: Build — Job Application Filings

- **Dataset ID:** `w9ak-ipjd`
- **Portal:** https://data.cityofnewyork.us/d/w9ak-ipjd
- **Source agency:** Department of Buildings (DOB)
- **Coverage:** Most job filings in DOB NOW system

### What we use it for
- **Permits & Construction** — residential filings by year
- **Permit status breakdown** — Approved, Permit Issued, CO Issued, etc.
- **KPI** — current year residential permit count

### Key fields
| Field | Type | Description |
|---|---|---|
| `filing_date` | date | When filed |
| `filing_status` | text | Approved, Permit Entire, CO Issued, etc. |
| `proposed_dwelling_units` | text | Number of proposed units |
| `borough` | text | Borough name |

### Notes
- We filter to `proposed_dwelling_units > '0'` for residential-only
- This is DOB NOW only. Legacy filings are in dataset `ic3t-wcy2`
  (DOB Job Application Filings) which we list but don't currently query.

---

## Data Sources We Explored But Didn't Use

| Source | Why not |
|---|---|
| PLUTO | Annual snapshots, too coarse for real-time tracking |
| ZoLa | Frontend for zoning lookup, not project tracking |
| ACRIS | Property transactions, not relevant to review pipeline |
| BIS | No public API, web-only |
| HPDOnline | Complaints/violations, not production tracking |
| DOB Classic (`ic3t-wcy2`) | Overlaps with DOB NOW; could add later |
| DOB Certificate of Occupancy (`bs8b-p36w`) | Could add as completion signal |
| MIH dataset (`m79g-k9r4`) | Geographic boundaries, not project tracking |

---

## Potential Future Data Sources

- **BSA actions** — needed once Q2 BSA Zoning Action pathway is active
- **DOB CO dataset** (`bs8b-p36w`) — certificates of occupancy as a
  construction completion signal
- **Census/ACS housing stock** — needed for accurate bottom-12 CD
  calculation per the charter formula
- **City Council Legistar** — for tracking Council-stage votes and
  Appeals Board (Q4) activity
