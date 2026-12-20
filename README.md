# Health Log

Personal blood pressure and weight tracker with an LCARS-inspired look. Plain HTML/CSS/JS, no build step.
Data lives only in the browser's local storage on the device.

- **Status**: latest readings, 7-day BP average, 30-day weight change, backup reminder.
- **Pressure / Weight**: log entries, trend chart (30d / 90d / all), history with delete.
- **Data**: save a JSON backup (iPhone share sheet → Save to Files), load it back (merges, no duplicates), CSV export, lb/kg.

Note: on iPhone, the home-screen app and Safari keep separate storage. Use one of them, and back up from that one.
