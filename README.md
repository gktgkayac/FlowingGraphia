# Flowing Graphia

Flowing Graphia is a locally hosted scientific web application for recovering calibrated numerical data from images of graphs. React and Vite handle browser interaction. A Python FastAPI service performs calibration, extraction, measurement, analysis, project validation and PDF generation.

## Features

- **Digitization Studio (Spatial CAD Instrument):** Calibrate scanned plots and PDFs (Cartesian, logarithmic, polar, date/time, DMS, scale bar), verify accuracy with a **4th-point calibration residual check**, straighten tilted camera photos with **4-Corner OpenCV Perspective Dewarp**, extract native vector paths directly with **Vector PDF (`PyMuPDF`)**, inspect results via a draggable **Before / After Split Curtain**, and score overlay accuracy with **Visual Confidence (`Match %`)**, plus a 60 fps RGB/HEX eyedropper, precision crosshair loupe, and quick ruler.
- **Smart Method Selection:** Automatically scores image features and recommends the best extraction engine with live preview and one-click apply.
- **Data Explorer, Signal Lab & Scientific Analysis:** Inspect calibrated tables, compute **Digitization Uncertainty Bands (`±Δx, ±Δy`)**, run the **Signal Processing & Spectral Lab** (`FFT`, Savitzky-Golay smoothing, 1st/2nd derivatives, cumulative AUC integral, baseline subtraction), convert physical units live (**Unit Converter**), audit data quality with the **Peer-Review Data Auditor (`A+` grade)**, solve forward/inverse queries (**What-If Solver**), auto-detect **Peaks, Valleys & FWHM**, overlay external reference **CSV** files, compare curves, discover 7 families of mathematical models, and export in `CSV`, `TSV`, `TXT`, `JSON`, `Gnuplot`, **Chart-Embedded Excel (`.xlsx`)**, **Reproducible Research Bundle (`.zip` with Jupyter `.ipynb` + `.bib` + CSV)**, `Engauge .dig`, or `Flowing Graphia .fgp`.
- **Dashboard Quick Export Hub & A4 Report Generator:** Export any saved project directly from the dashboard in `CSV`, `JSON`, `.xlsx`, `.zip` Research Bundle, `.dig`, or `.fgp`, or generate publication-ready A4 PDF & LaTeX reports across 13 configurable sections.
- **Batch PDF Figure Extractor & Project Library:** Extract all plots from multi-page scientific PDFs into ready-to-digitize projects, with search, tags, pinning, side-by-side comparison, and `.fgp` / `.dig` management.
- **Graphia Flux AI Assistant (Voice + Multimodal):** Floating multimodal AI agent (`Ctrl+V` image paste, **Voice Command microphone**, natural-language plot synthesis, equation/math solver, academic caption/code writer, and live control over 25+ app settings and navigation) powered by Gemini API (`.env`), local Ollama, or the built-in zero-key Python local engine.
- **Native Mobile PWA, Official Download Center & Real-Time Python Sync:** Installable Progressive Web App with a dedicated mobile interface, **Download & Desktop App Center (`/download`)** generating native Windows/macOS/Linux launchers, and a 100% Python real-time Desktop ↔ Mobile sync engine (`backend/sync.py`) with 3.5 s zero-loss auto-save.
- **Cloud-Ready Docker Deployment:** Ships with a multi-stage `Dockerfile` where the 100% Python FastAPI server serves both `/api` and the compiled SPA (`PUBLIC_MODE=1`) for one-click deployment on Hugging Face Spaces, Render, or Railway.
- **Command-Line Automation:** Save editable `.fgp` projects and automate repetitive digitization and export pipelines through `backend.cli`.

## Technology stack

React and Vite provide the interface. FastAPI and Uvicorn serve the local API. Pillow, PyMuPDF and OpenCV handle images and documents. NumPy and SciPy support numerical analysis, while Matplotlib and ReportLab generate reports.

## Prerequisites

On Windows, install 64-bit Python 3.12 and Node.js 22.12 or newer with npm. Make sure `python` points to Python 3.12 and `node` and `npm` are on PATH.

## Installation

Run these commands in PowerShell from the repository root. Package installation requires internet access.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
npm.cmd --prefix frontend ci
```

## Startup

```powershell
.\start.bat
```

The dashboard opens at http://127.0.0.1:5173. Keep both terminals open. The API listens on 127.0.0.1:8000. Check http://127.0.0.1:5173/api/health if startup fails. Stop both processes with Ctrl+C. Use a current Edge or Chrome browser. Free ports 5173 and 8000 before restarting.

## Quick example

Choose **Open project file** and select `examples/01_Complete_Demo/project.fgp`. In **Data Explorer**, inspect the ramp. Fit a linear model in **Mathematical Model Discovery** and compare it with the reference signal `12 + 1.6t` mV. Export the points as CSV.

See the [three example projects](examples/README.md) for the reference equations and exercises with overlapping curves and noisy scans.

## Typical workflow

1. **New Project** opens Studio. Choose, paste or drop a PNG, JPEG, BMP, TIFF or PDF. The properties panel switches pages or frames. Limits are 25 MiB and 24 megapixels per preview, with at most 16,384 pixels per side. PDF rendering uses 144 dpi.
2. **Calibration** accepts three known XY locations, floating axes with two ticks per axis, a polar reference or a scale bar. Cartesian scales support linear, logarithmic, ISO date/time and degrees-minutes-seconds. For clear upright or rotated plots, try Detect axes. Inspect the intersection and positive X and Y endpoints before confirming bounds. Drag references to correct them. Scroll to zoom and Shift-drag to pan.
3. **Layers & guides** controls background, calibrated grid, axis highlighting, guides and snapping. Click to place a guide, move it in Pan and edit angles in degrees clockwise from horizontal. Snapping projects new clicks to the nearest visible guide or grid within eight display pixels. Measurements are separate from curves. Set identical physical X and Y units, choose distance, angle or area, then click vertices. Angle uses the second vertex. Finish area closes a simple polygon. Edit replaces its vertices.
4. **Manual Digitization** creates curves. Click to add, drag to move, Ctrl-click to select and edit table cells to correct coordinates. Function mode sorts a single path by X for display and analysis. Relation preserves path order. Named styles are stored with browser preferences.
5. **Automatic Extraction** supports color traces, Segment Fill, Point Match, contour centers and outlines. Draw a region, pick a segment or draw a reference marker as appropriate. Preview before applying. Regions are limited to eight million pixels, with 5,000 output points per extraction. Grid removal can erase thin aligned strokes.
6. **Data Explorer** offers calibrated edits, statistics, geometry, interpolation, polynomial fitting and the two scientific tabs. Derived curves are separate. **Export** offers CSV, TSV, TXT, JSON and Gnuplot data with selected curves, independent blocks or shared columns. Sample original points, a union of X values, calibrated grid lines or intervals. Preview, copy, drag text or download. Use unique X for interpolation. Internal gaps are excluded and extrapolation is opt-in. Date values export as UTC seconds and DMS as decimal degrees.
7. **Save** stores the project locally. **Open Project** imports a file or resumes a library record. **Project Library** manages copies and downloads. Settings includes workflow help, tutorial restart and portable JSON preferences.

## Four original contributions

- **Smart Method Selection** ranks methods by image features. Scores indicate suitability, not measured accuracy. For detected lines, Smart starts with Studio's color extraction defaults. On full-resolution regions up to two million pixels it can check the filtered mask and try a tighter color band or denoising. It keeps changes only when they reduce isolated short marks without changing the retained stroke pixels. Choose **Analyze Image → Apply Recommended Method → Preview Extraction**. Check the target and gaps before **Apply Extraction**. You can still adjust **Advanced Settings**.
- **Mathematical Model Discovery** lets you select linear, quadratic, cubic, exponential, logarithmic, power and sinusoidal models. Click **Fit Selected Models** to compare fits on the original Y scale. Every successful fit is shown with any warnings. Failed fits include the reason. Recommendations require five or more distinct X values. Each recommended candidate needs at least two residual degrees of freedom and must beat the training mean on both RMSE and MAE in five interleaved folds ordered by X. For non-exact fits, AICc must beat the constant model by more than two units. A two-sided runs screen checks for systematic residual signs when both signs occur at least ten times (5% level adjusted for seven families). For raster traces on linear Y scales, the sign test treats differences within half a vertical pixel as ties. Metrics retain every observation. The simplest fit within two AICc units wins. Numerical ties at zero error favor fewer coefficients. AICc assumes independent Gaussian errors and counts variance. These checks assess the observed range and cannot establish future accuracy.
- **Sinusoidal fits** use `y = D + A sin(Bx + C)` and require at least 12 distinct observations covering a full cycle, with at least four sampling intervals per cycle on average. Spectral peaks initialize nonlinear least squares on the original samples. Weak, ambiguous or poorly sampled periods can be declined. JSON coefficients are ordered `[D, A, B, C]`. The named `sinusoidal` fields give vertical offset D, positive amplitude A, angular frequency B in radians per X unit, phase C in radians, horizontal shift −C/B, period 2π/B and frequency B/(2π). The shift is defined modulo one period.
- **Comparative Curve Analysis** aligns two curves sharing a calibration on their common X knots using linear interpolation. Check that both use the same physical units. Inspect correlations, errors, signed and absolute areas, intersections, coincident intervals and the difference profile. Neither scientific tab accepts date or polar coordinates.
- **Report Generator** provides 13 sections, configurable precision and tables, and a local preview. Run analyses first, enable their optional sections and select their source curves. Download saves the displayed PDF. Changes invalidate the preview.

## Projects and limitations

Version 1 FGP stores the complete original file, visited pages, references, points, guides, measurements, filters, recommendations and scientific studies. A project is limited to 48 MiB. Older FGP files without newer fields remain readable. Ctrl+Z and Ctrl+Y traverse up to 25 session edits, retaining references to at most two source files. Navigation, preferences and library management are outside undo. Reopening clears history.

Compatible replacement uses uniform full-frame scaling with an unchanged origin and page order. Source page counts and aspect ratios of visited pages must match. Confirm alignment yourself. If either source was cropped, shifted, padded or rotated, start a new project. Replacement clears image-specific filters and studies.

XML DIG import supports embedded PNG, numeric Cartesian systems including log axes, graph points and approximate styles. Export is restricted to a single image and a single linear three-point Cartesian system without disconnected paths or measurements. DIG retains graph points and calibration. Unit labels, guides, styling details, tool history and analysis results require FGP. See [FEATURE_PARITY.md](FEATURE_PARITY.md) for verification and limits.

## Command line

Run from the project root after setup. Choose new output filenames. Omit -o for standard output. Use --page for a one-based page and repeat --curve with IDs reported by inspect.

```powershell
.\.venv\Scripts\python.exe -m backend.cli --help
.\.venv\Scripts\python.exe -m backend.cli axes graph.png
.\.venv\Scripts\python.exe -m backend.cli process graph.png -o mask.png
.\.venv\Scripts\python.exe -m backend.cli digitize graph.png --axes 0 10 0 100 --settings filters.json -o study.fgp
.\.venv\Scripts\python.exe -m backend.cli inspect study.fgp
.\.venv\Scripts\python.exe -m backend.cli export study.fgp --format gnuplot --precision 12 -o graph.dat
.\.venv\Scripts\python.exe -m backend.cli extract-image study.fgp -o rendered.png
.\.venv\Scripts\python.exe -m backend.cli import-dig input.dig -o converted.fgp
.\.venv\Scripts\python.exe -m backend.cli export-dig study.fgp --accept-loss -o exchange.dig
```

Inspect axis candidates first. Supply xmin xmax ymin ymax or use --calibration with a Calibration JSON object. Example filters.json is `{"method":"segment","spacing":8}`. Export accepts --settings with options such as `{"sampling":"interval","step":0.5,"interpolation":"linear"}`.

## Code map

| Location | Responsibility |
|---|---|
| `backend/main.py`, `projects.py`, `dig.py`, `cli.py` | Local FastAPI service, validated `.fgp` library, batch PDF figure extraction, XML `.dig` interchange, CLI |
| `backend/agent.py`, `backend/sync.py`, `backend/signal_lab.py` | Graphia Flux AI engine, Desktop ↔ Mobile sync, Signal Lab (FFT/SG/AUC), Uncertainty, `.xlsx` charts, `.zip` Jupyter bundle, Vector PDF, Dewarp, Visual Confidence, Data Auditor & What-If Solver |
| `backend/images.py`, `processing.py`, `extraction.py`, `recommendations.py` | Pillow and PyMuPDF decoding, OpenCV masks, automatic extraction and Smart Method scoring |
| `backend/calibration.py`, `coordinates.py`, `workspace.py`, `digitization.py` | Coordinate transforms, 4th-point residual checks, guides, measurements, axis detection and point edits |
| `backend/analysis.py`, `science.py`, `model_fitting.py`, `curve_comparison.py`, `exports.py` | NumPy and SciPy calculations, peak/valley & FWHM analysis, model discovery and multi-format export |
| `backend/reporting.py`, `report_style.py` | Matplotlib figures and ReportLab A4 PDF layout |
| `frontend/src/App.jsx`, `syncClient.js`, `mobile.css` | Routing, Dashboard Quick Export Hub, real-time sync client, PWA & responsive mobile design system |
| `frontend/src/components/` (`TopNav.jsx`, `MobileNav.jsx`, `AiCopilot.jsx`) | Desktop navigation + 1-click Mobile preview, Mobile top/bottom bars + Day/Night themes, Graphia Flux UI |
| `frontend/src/pages/` (`Studio.jsx`, `Smart.jsx`, `Explorer.jsx`, `Reports.jsx`, `Projects.jsx`, `Preferences.jsx`) | Interactive CAD Studio, Smart Method, Data Explorer, Report Generator, Project Library and Settings |

### Optional: Graphia Flux Gemini API setup

Graphia Flux works out of the box with the built-in Python local engine and local Ollama. To enable free-form multimodal Gemini reasoning, create a local `.env` file in the repository root (already gitignored):

```env
GEMINI_API_KEY=your_api_key_here
```

Run `.\.venv\Scripts\python.exe -m unittest discover -s backend -t .` (`64` backend tests) and `npm.cmd --prefix frontend run build` for verification.

## Privacy and licensing

The runtime uses loopback services and local files. Keep it off public networks. The local Project Library creates `.flowing-graphia/` beside the app on the first save and recreates it on the next save if missing. Each `<id>.fgp` stores a project including its source, calibration, points and saved analyses. Temporary files are used during saves. Back up this folder when moving your projects and keep it out of version control. A cloud-synced folder may synchronize them independently. Browser storage holds preferences and tutorial state. FGP embeds every page of the source including original metadata. Review it before sharing. Reports and data may also contain sensitive content.

The Engauge test fixtures include their own [notice](backend/fixtures/engauge/NOTICE.md) and license. See [third-party notices](THIRD_PARTY_NOTICES.txt). [PyMuPDF licensing](https://pymupdf.readthedocs.io/en/latest/about.html) offers AGPL and commercial terms. Review applicable obligations before redistributing the application or a bundled environment.
