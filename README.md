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
| ZAP Projects | [hgx4-8ukb](https://data.cityofnewyork.us/d/hgx4-8ukb) | Land use applications |
| HPD Affordable Housing | [hg8x-zxpr](https://data.cityofnewyork.us/d/hg8x-zxpr) | Affordable unit production |
| DOB NOW Filings | [w9ak-ipjd](https://data.cityofnewyork.us/d/w9ak-ipjd) | Residential permits |

The tracker loads everything live from the Socrata API, so it's always as current as NYC Open Data (DCP typically refreshes ZAP monthly). There's no data to download or regenerate.

## Running locally

Open `src/index.html` in a browser. You can also serve it over HTTP:

```
cd src
python3 -m http.server 8000
```

Then visit http://localhost:8000.
