---
description: Check data freshness and download the latest ZAP CSV if a newer version is available
---

# Update Data

Compare the recency of the local CSV data vs the NYC Open Data export, download the fresher version if needed, and regenerate the app's JSON.

## Steps

1. **Check local CSV recency** (if it exists):

```bash
python3 -c "
import csv, os
path = 'data/zap_projects.csv'
if not os.path.exists(path):
    print('No local CSV found.')
    raise SystemExit
print(f'File modified: {os.path.getmtime(path)}')
max_milestone = ''
max_filed = ''
with open(path, newline='', encoding='utf-8') as f:
    reader = csv.DictReader(f)
    for row in reader:
        m = row.get('current_milestone_date', '')
        a = row.get('app_filed_date', '')
        if m > max_milestone: max_milestone = m
        if a > max_filed: max_filed = a
print(f'Latest current_milestone_date: {max_milestone}')
print(f'Latest app_filed_date: {max_filed}')
"
```

2. **Check the remote CSV last-modified date** from the Socrata export endpoint:

```bash
curl -sI "https://data.cityofnewyork.us/api/views/hgx4-8ukb/rows.csv?accessType=DOWNLOAD" | grep -i "last-modified\|X-SODA2-Truth-Last-Modified"
```

3. **Compare and act**:
   - If the **remote CSV is newer** than the local file's modification date: download it, replacing `data/zap_projects.csv`:
     ```bash
     curl -o data/zap_projects.csv "https://data.cityofnewyork.us/api/views/hgx4-8ukb/rows.csv?accessType=DOWNLOAD"
     ```
   - Then regenerate the app JSON:
     ```bash
     python3 convert_csv.py
     ```
   - If the **local CSV is already up to date**: do nothing, just report that.

4. **Also check Socrata JSON API recency** to compare against the CSV:

```bash
curl -s "https://data.cityofnewyork.us/resource/hgx4-8ukb.json?\$select=max(current_milestone_date)%20as%20latest_milestone,max(app_filed_date)%20as%20latest_filed&\$limit=1"
```

5. **Final decision**:
   - If the regenerated `src/zap_projects.json` has fresher data than the Socrata JSON API: keep it (app loads JSON first).
   - If the Socrata JSON API is fresher: remove `src/zap_projects.json` so the app falls back to live API.
   - Report what was done and the final data freshness.

## Download URL

The full CSV export is available at:
```
https://data.cityofnewyork.us/api/views/hgx4-8ukb/rows.csv?accessType=DOWNLOAD
```

This is the Socrata export of the ZAP Project Data dataset. It's typically updated monthly by DCP.

## Notes

- The app tries `src/zap_projects.json` first; if missing, it falls back to the Socrata JSON API.
- The CSV is preferred when fresher because it includes ELURP classification that may lag in the API.
- The Socrata dataset ID is `hgx4-8ukb`.
