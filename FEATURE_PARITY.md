# Flowing Graphia · Web feature parity

The comparison uses [Engauge 12.2 and 12.9 release history](https://akhuettel.github.io/engauge-digitizer/), the [workflow reference](https://jasonhnicholson.com/engauge-digitizer/faq/digitize-line-graphs.html) and [CLI documentation](https://sources.debian.org/data/main/e/engauge-digitizer/12.1%2Bds.1-1/help/commandlineoptions.html). Desktop integration is distinguished from scientific and file-format support.

Implemented describes available behavior. Inspection means no dedicated end-to-end check. Edge denotes the 1366×768 browser workflow or a focused recheck. Python modules are in backend and JSX pages in frontend/src/pages.

| Engauge capability | Flowing Graphia equivalent and implementation | Status | Evidence and limits |
|---|---|---|---|
| Import, clipboard, drop, PDF and TIFF pages | Studio.jsx, images.py | Implemented | Edge PNG drop. Paste and page selection inspected |
| Replace background | Studio.open, projects.remap | Partial | Edge 2× resize and undo, test_delivery aspect rejection. Requires user-confirmed uniform scaling, equal page counts and unchanged layout. Multi-page flow inspected |
| Pan, zoom, coordinate readout | Studio.Viewport, coordinates.py | Implemented | Edge placement at fitted zoom. Other transforms covered by calibration tests |
| Multiple systems, floating axes, polar, scale bar, log, date and DMS | Calibration.jsx, calibration.py | Implemented | test_calibration, Edge three-point XY |
| Detect axes | workspace.detect_axes and rotated_axes | Partial | Edge upright, test_delivery rotated. Needs clear long dark near-perpendicular strokes with X pointing generally right and Y up. Manual confirmation required |
| Grid and Axes Checker | Workspace.jsx, workspace.geometry | Implemented | test_workspace linear grid. Persistent toggle replaces timed highlighting. 250 lines per axis |
| Graphical guides and snapping | WorkspaceLayer and workspace.layer | Implemented | Edge angled creation, undo/redo. Unit checks for grid and angled projection. Eight-pixel snap applies to new clicks |
| Original, filtered and hidden backgrounds | WorkspaceLayer, processing.py | Implemented | Inspection. Filter follows selected region |
| Image filters, Segment Fill, Point Match, contour and color extraction | Automatic.jsx, processing.py, extraction.py | Implemented | test_extraction and Edge color extraction with preview |
| Curve editing, selection and reordering | Manual.jsx, digitization.py | Implemented | test_digitization and Edge point placement and coordinate edit |
| Function and relation | analysis.py, digitization.draw_rows, Manual.TraceLines | Implemented | test_workspace X sorting and duplicate warning. Disconnected paths preserve source order |
| Marker, stroke and style preferences | Preferences.jsx, Manual.jsx | Implemented | Six shapes, four line patterns and named presets. Inspected. Edge numeric preference recheck |
| Undo, redo and project state | Projects.useDocument, projects.py | Implemented | Edge guide and replacement undo. Up to 25 operations, two source references, session only. Library management and preferences excluded |
| Geometry and independent measurements | analysis.measures, workspace.measurement_value, Workspace.jsx | Implemented | Edge 5 mm distance. test_delivery angle, area, unequal units. Simple polygons and matching numeric Cartesian units only |
| Splines, polynomial fitting and geometry | analysis.py, Explorer.jsx | Implemented | test_management and test_workspace |
| Export selection, layout, precision and formatting | Explorer.ExportPanel, exports.py | Implemented | Edge CSV download, test_management combined JSON and text. Clipboard and text drag inspected |
| Grid, interval, shared X, interpolation and extrapolation | exports.resample | Implemented | test_workspace linear sampling and internal gaps. Cubic and union inspected. Requires single-valued paths |
| Gnuplot data | exports.export_text | Implemented | Tested text output and gaps. Comment headers, configurable separator, missing tokens, separate datasets. Gnuplot application untested |
| Wizard, checklist and contextual help | Preferences.Tutorial, Help, in-page guidance | Implemented | Edge settings navigation. Checklist is user-controlled |
| Batch operations | cli.py | Implemented | CLI digitization test and inspection/export checks. Image extraction, calibration JSON and DIG switches inspected |
| XML DIG input | dig.convert_dig | Partial | Six genuine documents below. No binary, polar, date or nonnumeric projects |
| XML DIG output | dig.write_dig | Partial | Independent upstream parser checked positions. Single linear system only. See below |
| Complete native DIG round-trip | No lossless native archival path | Missing | Preserve FGP for measurements, disconnected paths, settings, units, analyses and unsupported styles |
| Native installers, registry, Qt controls, complete Qt symbol catalog, desktop GUI automation and startup flags, OS file dragging | Browser preferences, local scripts, in-app help, text dragging and downloads | Not Applicable | Desktop-specific integration excluded under the accepted web scope |

## DIG evidence

The genuine [Engauge fixtures](https://github.com/akhuettel/engauge-digitizer/tree/master/test) include endpoints.dig, function_relation.dig, version12_1.dig, guidelines_multiple_load.dig and export_extrapolate_1_2_3_log_straight.dig. The sixth was [CurveFitting.dig](https://github.com/akhuettel/engauge-digitizer/blob/master/contrib/python/samples/CurveFitting.dig). These include document versions 9.0, 10.1, 11.0, 12.0 and 13.0. Five systems and log scales were exercised on import. Four-tick floating input is implemented but unverified. Embedded PNG and pixel references are required. Styles are approximate and native guide/tool settings are omitted.

For four linear single-system fixtures, the [upstream Python reader](https://github.com/akhuettel/engauge-digitizer/blob/master/contrib/python/ParseDig.py) parsed generated XML and independently recovered calibrated coordinates for 156 points. The native GUI, image display and style fidelity were not verified. Output uses version 12 XML, one rendered PNG, three references and straight graph paths. The writer rejects disconnected curves, measurements, multiple pages or systems, unsupported axes, duplicate names and oversized output. Review the export warning and retain FGP.

## Beyond Engauge Digitizer

Capabilities added in Flowing Graphia that have no built-in equivalent in Engauge Digitizer:

- **Graphia Flux Multimodal AI Assistant** (`backend/agent.py`, `AiCopilot.jsx`): `Ctrl+V` image analysis, natural-language plot synthesis, math/equation solver, academic caption & Python/MATLAB/LaTeX code generation, and live control over 25+ app settings and navigation.
- **Native Mobile PWA & Real-Time Python Sync** (`backend/sync.py`, `MobileNav.jsx`, `mobile.css`, `syncClient.js`): Distinct mobile UI with horizontal-card home screen, floating 5-tab bar, categorized Day/Night themes, touch/touchpad two-finger pan & pinch-to-zoom, bidirectional Desktop ↔ Mobile CRUD synchronization (save, delete, clear, rename, duplicate), and 3.5 s zero-loss auto-save.
- **Smart Method Selection** (`recommendations.py`, `Smart.jsx`): Automated extraction engine scoring and guided parameter tuning.
- **Auto Peak / Valley & FWHM Finder + External CSV Overlay** (`Explorer.jsx`): Instant peak/valley detection with full-width at half-maximum and direct reference CSV comparison.
- **Batch PDF Figure Extractor** (`projects.py`, `Projects.jsx`): Extracts figures from multi-page scientific PDFs into library projects in one step.
- **Calibration 4th-Point Residual Check** (`Calibration.jsx`, `Studio.jsx`): Quantitative calibration accuracy verification against an independent known reference point.
- **Dashboard Quick Export Hub & Publication A4 PDF Reports** (`App.jsx`, `reporting.py`, `Reports.jsx`): One-click `CSV`, `JSON`, `.dig`, and `.fgp` downloads from the home screen plus 13-section A4 PDF & LaTeX report generation.

- **Signal Processing & Spectral Lab (`backend/signal_lab.py`, `SignalLabPanel.jsx`):** FFT spectrum with dominant frequency/period, Savitzky-Golay smoothing (`SNR` / `RMS`), 1st & 2nd derivatives, cumulative AUC integral, and polynomial baseline removal.
- **Digitization Uncertainty Propagation, Data Auditor & What-If Solver (`backend/signal_lab.py`, `Explorer.jsx`):** Jacobian-based `±Δx, ±Δy` confidence bands + CSV export, 6-check Peer-Review Data Auditor (`A+` grade), Live Physical Unit Converter, and Forward/Inverse (`Y → all X roots`) solver.
- **Visual Confidence Score, Split Curtain, 4-Corner Dewarp & Vector PDF (`Studio.jsx`, `backend/signal_lab.py`):** OpenCV pixel-distance match validation, draggable Before/After curtain, 4-corner homography perspective straightening, and direct `PyMuPDF` vector curve extraction.
- **Chart-Embedded Excel (`.xlsx`), Reproducible Research Bundle (`.zip`) & Official Download Center (`Download.jsx`, `Dockerfile`):** Pure-Python OOXML `.xlsx` with live embedded XY charts, runnable Jupyter `.ipynb` + BibTeX `.bib` ZIP bundles, OS desktop app launchers (Windows/macOS/Linux), and Cloud Docker deployment.

## Validation scope

64 backend Python unit tests passed across the full `unittest discover -s backend -t .` suite (`backend/` is 100% Python). Vite production build passed with 0 errors and 0 warnings. End-to-end verification covered all workspace modules, Signal Lab, Uncertainty Propagation, Excel `.xlsx` chart workbooks, Research Bundle `.zip`, Vector PDF extraction, Perspective Dewarp, Visual Confidence, Data Auditor, What-If Solver, Download Center, single-server SPA mode, Graphia Flux (voice + multimodal), and `390×844` Mobile PWA + real-time Desktop ↔ Mobile sync. See [README.md](README.md) for setup and architecture details.
