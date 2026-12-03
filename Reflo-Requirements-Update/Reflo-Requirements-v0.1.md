# Reflo — High-level requirements v0.1

## Purpose

Reflo is a mobile-first map workspace for saving places, linking evidence to them, and comparing options before making a decision. The first use case is choosing which houses for sale to visit and recording what you find on site.

The web app will live at https://www.reflo.nl. Android is the first platform. Prove the house-visit workflow on Android before adding downloadable basemaps. iPhone follows the Android work.

## Android milestone — House visits

1. **Save a house.** Drop a pin or enter coordinates, give it a name, and attach the listing URL. Record the visit status as Shortlisted, To visit, Visited, or Ruled out.
2. **Find and compare houses.** Show the same saved houses in a map and a list. Filter both by visit status and minimum access-road score. Show unrated properties explicitly, with an option to include them.
3. **Review a house.** Add free-text notes and score predefined review items. Start with access road on a 0–10 scale. Use 0 for no road access, 5 for an accessible unpaved road, and 10 for a fully paved road with lighting and trees. Leave unknown scores blank. Keep measured route restrictions separate from the subjective score.
4. **Keep house records available without a connection.** Saved records and review edits must survive closing and reopening the app. Reading and editing saved records from the list must work when the basemap is unavailable.

## Data and maps

Reflo organizes saved locations into lists. Each location has a stable ID, coordinates, a name, an optional URL, and notes. Each list defines its own criteria using stable keys, value types, and validation rules. Locations store their answers by criterion key. The first list is **Houses**, with an **Access road** score from 0 to 10. Geographic evidence can eventually apply to a point, an area, or a road segment.

The Android prototype uses MapLibre with the OpenStreetMap-derived OpenFreeMap Liberty basemap. Evaluate provider support and terms when downloadable coverage is prioritized.

## Later capabilities

| Capability | High-level requirement |
| --- | --- |
| Manage lists and criteria | Create and switch between location lists and edit criterion definitions in the app. |
| Downloadable basemaps | After proving the Android workflow, download a selected area, show download status and coverage, and verify that the map reopens in airplane mode. |
| Web and sync | Use a private personal workspace, sync Android and web edits without duplicates or silent conflict loss, and show pending and synced states. |
| Find places by map filters | Search within a selected area using external map and dataset filters, then save matching places. Start with filtering saved houses. |
| Tourism analysis | Link historical visitor or overnight-stay figures and nearby tourism providers to a location. Keep source, geographic coverage, period and update date visible so trends can be compared at the appropriate scale. |
| Agriculture analysis | Link crop and supply data where available. Assess possible shortages using separate demand and supply evidence, and label evidence gaps. |
| Vehicle-aware navigation | Plan and eventually navigate routes using vehicle height, width, length and weight. Flag missing or uncertain restriction coverage and make it visible in route results. |
| Assistant integration | Give ChatGPT scoped access to search places, reviews and linked datasets through a backend API. Consider MCP once there is a concrete assistant workflow. Add writes only with explicit user control. |
| iPhone | Bring the proven Android field workflow to iPhone and validate local persistence and any offline map support there. |

## Prove the Android workflow

Use one real house-search area and three to five listings. Save and find houses, mark visit progress, record notes and scores, and verify that edits survive a restart. Test saved records in airplane mode independently of the basemap. Revisit downloadable maps after the house-visit workflow is proven.
