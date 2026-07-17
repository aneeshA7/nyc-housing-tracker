# NYC Housing Tracker

Tracking the impact of NYC's 2025 Charter Amendments on housing production.

In November 2025, NYC voters approved four charter amendments (Questions 2-5) creating faster review paths for affordable housing and modest land use changes. This tracker monitors how those changes are affecting housing production using live city data.

## What it tracks

- **Review pipeline** — active land use projects by stage (ULURP, ELURP, Non-ULURP)
- **Review timelines** — pre- vs post-charter duration comparison
- **Affordable housing production** — HPD-tracked units by year and community district
- **Permits & construction** — DOB residential permit filings
- **Bottom 12 community districts** — eligible for Fast Track rezoning under Q2

## Data sources

All data comes from [NYC Open Data](https://data.cityofnewyork.us):

| Source | Dataset | Usage |
|---|---|---|
| DCP ZAP Projects | [CSV download](https://www.nyc.gov/content/planning/pages/resources/datasets/zoning-application-portal) | Land use applications (primary) |
| ZAP Socrata | [hgx4-8ukb](https://data.cityofnewyork.us/d/hgx4-8ukb) | Land use applications (fallback) |
| HPD Affordable Housing | [hg8x-zxpr](https://data.cityofnewyork.us/d/hg8x-zxpr) | Affordable unit production |
| DOB NOW Filings | [w9ak-ipjd](https://data.cityofnewyork.us/d/w9ak-ipjd) | Residential permits |

The tracker loads HPD and DOB data live from the Socrata API. ZAP data comes from a local JSON file converted from DCP's monthly CSV export (which includes ELURP classification not yet available in the Socrata version).

## Updating ZAP data

The easiest way is using the Claude Code skill:

```
/update-data
```

This checks the remote freshness, downloads the CSV if newer, and regenerates the JSON.

Manually:

1. Download the latest CSV: `curl -o data/zap_projects.csv "https://data.cityofnewyork.us/api/views/hgx4-8ukb/rows.csv?accessType=DOWNLOAD"`
2. Run `python3 convert_csv.py`
3. This produces `src/zap_projects.json`, which the tracker loads

## Running locally

Open `src/index.html` in a browser. Since the app fetches local JSON and remote APIs, you'll need to serve it over HTTP:

```
cd src
python3 -m http.server 8000
```

Then visit http://localhost:8000.
