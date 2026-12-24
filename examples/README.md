# Flowing Graphia demonstrations

Start with **Open project file** and select [01_Complete_Demo/project.fgp](01_Complete_Demo/project.fgp). Each project embeds its original `graph.png`. Import the PNG separately to start from scratch.

All plots are synthetic. The equations below define the reference signals, with time **t** in seconds and voltage **V** in mV. Saved points come from Flowing Graphia extraction on the PNGs, using the individual trace colors and contour centers for scatter. They are not samples copied from the equations. Calibration uses the lower left, lower right and upper left ticks. All vertical scales run from 0 to 100 mV.

## 01 · Complete demo (0–12 s)

Explore statistics and cubic interpolation in Data Explorer. In Mathematical Model Discovery, switch curves and fit all seven models. Expect **linear** `12 + 1.6t`, **quadratic** `34 + 0.23t²` and **sinusoidal** `78 + 11 sin(πt/2 − 0.6)`. Open Comparative Curve Analysis for the saved ramp/rise comparison, then try CSV export and a PDF report.

## 02 · Complex graph (1–11 s)

Try Smart Method Selection, then pick individual colors. Segment Fill isolates only part of this plot. The blue **exponential** is `9 exp(0.215t)`. The two **logarithmic** signals are `9 + 28 ln(t)` and `12 + 27.6 ln(t)`. Purple dashes follow `49 + 24 sin(1.5t)`. The olive quadratic `15 + 0.55t²` has real gaps at 3.3–4.1 and 7.4–8.6 s.

Crossings split both log traces. Model Discovery requires a continuous path or scatter series. Preserve real gaps. Inspect the pink sample near 5.25 s in Manual Digitization. A crossing divides its outline, but contour centers now return 20 detections for 20 markers along `88 − 5.8t`.

## 03 · Noisy graph (0–12 s)

Preview Auto Clean, toggle Original/Processed and inspect the annotation colors before applying. Compare with manual grid removal and color filtering. The saved project uses the original noisy scan. Blue extraction returned 278 points on one path before and after cleaning. Expect a **sinusoid** `50 + 30 sin(π(t − 1)/3)` with a 6 s period.
