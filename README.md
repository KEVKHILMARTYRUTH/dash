# Health Log

Personal blood pressure and weight tracker with an LCARS-inspired look. Plain HTML/CSS/JS, no build step.
Data lives only in the browser's local storage on the device.

- **Status**: latest readings, 7-day BP average, 30-day weight change, backup reminder.
- **Pressure / Weight**: log entries, trend chart (30d / 90d / all), history with delete.
- **Profiles**: tabs at the top, one per person. Each profile has its own data, trackers and backup file. With more than one profile, Status always opens on the ALL tab, which shows every profile's status at a glance; Data can also save one backup file with every profile.
- **Meds**: set up each prescription or OTC vitamin once (form: pill, capsule, liquid, ointment, injection, inhaler, patch, drops or other; dosage, time of day: AM, PM, AM + PM or any time; repeats daily, weekly or monthly from a start date; pills on hand, refill amount, last picked up). Daily logging is one box per time of day (AM, PM, and Daily if used); weekly and monthly meds join those boxes on their due days. Only checked doses are deducted. + REFILL adds the refill amount to what is on hand and sets the pick-up date to today.
- **Devices**: supplies used one at a time until they expire (sensors, infusion sets, lenses). START NEW begins the next one and uses a spare; MARK FAILED records when one stopped working early and counts the days lost. Each device has a log of every one used and how it ended.
- **Food**: AM and PM feeding check-off, plus a water refresh due every 2 days from a start date you pick. One done a day late still counts.
- **Trackers**: turn blood pressure, weight, meds or devices on or off per profile in Data, and choose whether AM and/or PM show on Status.
- **Refresh** (↻ top right, or in Data): pulls the newest version of the site.
- **Data**: save a JSON backup (iPhone share sheet → Save to Files), load it back (merges, no duplicates), CSV export, lb/kg.

Note: on iPhone, the home-screen app and Safari keep separate storage. Use one of them, and back up from that one.
