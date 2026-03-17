"""Convert DCP ZAP CSV export to JSON for the tracker.

Usage:
    python3 convert_csv.py

Reads:  data/zap_projects.csv
Writes: src/zap_projects.json

Download the latest CSV from:
  https://www.nyc.gov/content/planning/pages/resources/datasets/zoning-application-portal
"""

import csv
import json
import os
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
CSV_PATH = os.path.join(SCRIPT_DIR, 'data', 'zap_projects.csv')
JSON_PATH = os.path.join(SCRIPT_DIR, 'src', 'zap_projects.json')

# Only include fields the tracker actually uses
FIELDS = [
    'project_id',
    'project_name',
    'project_brief',
    'project_status',
    'public_status',
    'ulurp_non',
    'actions',
    'ulurp_numbers',
    'ceqr_type',
    'ceqr_number',
    'primary_applicant',
    'applicant_type',
    'borough',
    'community_district',
    'current_milestone',
    'current_milestone_date',
    'app_filed_date',
    'noticed_date',
    'certified_referred',
    'completed_date',
    'mih_flag',
]


def main() -> None:
    if not os.path.exists(CSV_PATH):
        print(f'Error: {CSV_PATH} not found.')
        print('Download the latest CSV from:')
        print('  https://www.nyc.gov/content/planning/pages/resources/datasets/zoning-application-portal')
        sys.exit(1)

    # Boolean fields that need lowercase normalization
    # (CSV has "True"/"False", JS expects "true"/"false")
    bool_fields = {'mih_flag', 'flood_zone_a', 'flood_zone_shadedx'}

    rows = []
    with open(CSV_PATH, newline='', encoding='utf-8') as f:
        reader = csv.DictReader(f)
        for row in reader:
            trimmed = {}
            for field in FIELDS:
                val = row.get(field, '').strip()
                if val:
                    trimmed[field] = val.lower() if field in bool_fields else val
            rows.append(trimmed)

    # Separate into active and recently completed for smaller payloads
    active = [r for r in rows if r.get('project_status') == 'Active']
    completed_since_2020 = [
        r for r in rows
        if r.get('project_status') == 'Complete'
        and (r.get('completed_date', '') >= '2020-01-01')
    ]

    output = {
        'generated': csv_mod_date(),
        'source': os.path.basename(CSV_PATH),
        'total_rows': len(rows),
        'active': active,
        'completed_since_2020': completed_since_2020,
    }

    with open(JSON_PATH, 'w', encoding='utf-8') as f:
        json.dump(output, f, separators=(',', ':'))

    active_elurp = sum(1 for r in active if r.get('ulurp_non') == 'ELURP')
    print(f'Converted {len(rows)} total projects')
    print(f'  {len(active)} active ({active_elurp} ELURP)')
    print(f'  {len(completed_since_2020)} completed since 2020')
    print(f'Written to {JSON_PATH} ({os.path.getsize(JSON_PATH) / 1024:.0f} KB)')


def csv_mod_date() -> str:
    """Return the CSV file's modification date as ISO string."""
    import datetime
    ts = os.path.getmtime(CSV_PATH)
    return datetime.datetime.fromtimestamp(ts).strftime('%Y-%m-%d')


if __name__ == '__main__':
    main()
