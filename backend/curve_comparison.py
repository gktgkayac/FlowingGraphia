"""Piecewise linear comparison on the union of observed knots."""
import numpy as np
from scipy.stats import spearmanr

from .analysis import arrange
from .model_fitting import errors


def paths(values, curve):
    if curve.breaks != sorted(set(curve.breaks)) or any(
            not 0 < b < len(values) for b in curve.breaks):
        raise ValueError("Invalid path breaks.")
    segments = []
    for segment in np.split(values, curve.breaks):
        if len(segment) < 2:
            raise ValueError("Each path needs at least two points.")
        dx = np.diff(segment[:, 0])
        if curve.kind == "relation" and curve.lines and not (np.all(dx > 0) or np.all(dx < 0)):
            raise ValueError("Connected paths must be single-valued and monotone in X.")
        segments.append(arrange(segment, "asc", "reject")[0])
    segments.sort(key=lambda s: s[0, 0])
    if any(a[-1, 0] >= b[0, 0] for a, b in zip(segments, segments[1:])):
        raise ValueError("Disconnected paths overlap in X.")
    return segments


def compare(left, right):
    aligned, crossings, coincident = [], [], []
    signed = absolute = 0.
    i = j = 0
    while i < len(left) and j < len(right):
        a, b = left[i], right[j]
        lo, hi = max(a[0, 0], b[0, 0]), min(a[-1, 0], b[-1, 0])
        i += int(a[-1, 0] <= b[-1, 0])
        j += int(b[-1, 0] <= a[-1, 0])
        if lo >= hi:
            continue
        knots = np.union1d(a[:, 0], b[:, 0])
        x = knots[(knots >= lo) & (knots <= hi)]
        u, v = np.interp(x, *a.T), np.interp(x, *b.T)
        d = v-u
        aligned.append(np.column_stack((x, u, v, d)))
        zero = abs(d) <= 32*np.finfo(float).eps * max(max(abs(u)), max(abs(v)))
        for k in np.flatnonzero(zero):
            if k and zero[k-1]:
                continue
            end = k
            while end+1 < len(x) and zero[end+1]:
                end += 1
            if end > k:
                coincident.append([x[k], x[end]])
            else:
                crossings.append([x[k], u[k]])
        for k, width in enumerate(np.diff(x)):
            p, q = d[k:k+2]
            signed += width*(p+q)/2
            if p < 0 < q or q < 0 < p:
                t = p/(p-q)
                absolute += width*(abs(p)*t+abs(q)*(1-t))/2
                if not (zero[k] or zero[k+1]):
                    crossings.append([x[k]+width*t, u[k]+t*(u[k+1]-u[k])])
            else:
                absolute += width*abs(p+q)/2
    if not aligned:
        raise ValueError("No shared interval of positive width.")
    _, u, v, d = np.vstack(aligned).T
    variable = np.ptp(u) > 0 and np.ptp(v) > 0
    metrics = {"Pearson": np.corrcoef(u, v)[0, 1] if variable else None,
               "Spearman": spearmanr(u, v).statistic if variable else None,
               **errors(d), "Mean difference": d.mean(), "Max |difference|": max(abs(d)),
               "Signed area": signed, "Absolute area": absolute}
    return dict(metrics=metrics, columns=["X", "Reference", "Comparison", "Difference"],
                segments=[s.tolist() for s in aligned],
                ranges=[[s[0, 0], s[-1, 0]] for s in aligned],
                intersections=sorted(crossings), overlaps=coincident,
                note=f"Comparison minus reference. Linear interpolation at {len(d)} distinct shared "
                "knots from both series, equally weighted. Scatter sorted by X. Areas integrate "
                "linear segments exactly. Gaps excluded. Correlation undefined for constant data.")
