"""Least squares in measured Y. AICc counts the unknown Gaussian variance."""
from statistics import NormalDist

import numpy as np
from scipy.optimize import least_squares

from .analysis import polynomial


def errors(delta):
    scale = np.max(abs(delta))
    rmse = scale * np.sqrt(np.mean((delta/scale)**2)) if scale else 0.
    return {"RMSE": float(rmse), "MAE": float(np.mean(abs(delta)))}


MODELS = ("linear", "quadratic", "cubic", "exponential", "logarithmic", "power", "sinusoidal")
PATTERN = "Residuals show a systematic pattern."


def aicc(n, k, rmse):
    return 2*n*np.log(rmse) + 2*k + 2*k*(k+1)/(n-k-1)


def sinusoid(x, y, training, warnings):
    """Fit centered sine/cosine quadratures and cycles across the observed span."""
    n = len(x)
    if n < (9 if training else 12) or not np.ptp(y):
        raise ValueError("Sinusoidal fitting needs at least 12 varying observations.")
    span, scale = np.ptp(x), np.ptp(y)
    origin, offset = x.min() + span/2, y.mean()
    t, v = (x-origin)/span, (y-offset)/scale
    order = np.argsort(t)
    # Interpolation is only for spectral seeds. All estimation and scoring use
    # the original pairs, including irregularly spaced and descending X.
    uniform = np.interp(np.linspace(-.5, .5, n), t[order], v[order])
    power = abs(np.fft.rfft(uniform-uniform.mean(), 8*(n-1)))
    peaks = np.flatnonzero((power[1:-1] > power[:-2]) & (power[1:-1] >= power[2:])) + 1
    limit = (n-1)/(3 if training else 4)
    peaks = peaks[peaks <= 8*limit]
    seeds = peaks[np.argsort(power[peaks])[-4:]]/8
    angle = 2*np.pi*t

    def residual(p):
        d, s, c, cycles = p
        return d + s*np.sin(cycles*angle) + c*np.cos(cycles*angle) - v

    def jacobian(p):
        _, s, c, cycles = p
        sn, cs = np.sin(cycles*angle), np.cos(cycles*angle)
        return np.column_stack((np.ones(n), sn, cs, angle*(s*cs-c*sn)))

    solutions = []
    for seed in np.unique(np.r_[1., seeds]):
        initial = np.linalg.lstsq(jacobian([0, 0, 0, seed])[:, :3], v, rcond=None)[0]
        trial = least_squares(residual, np.r_[initial, seed], jac=jacobian,
                              bounds=([-np.inf]*3+[.25], [np.inf]*3+[limit+.5]),
                              gtol=1e-13, xtol=1e-13, max_nfev=100)
        if trial.success:
            solutions.append(trial)
    if not solutions:
        raise ValueError("No stable periodic fit.")
    best = min(solutions, key=lambda trial: trial.cost)
    d, s, c, cycles = best.x
    # Leave room for endpoint omissions in held-out folds. Reject subcycle
    # trends, undersampling and poorly observed phase intervals.
    phases = np.sort(np.mod(cycles*t, 1))
    if (cycles < (.75 if training else 1) - 1e-8 or cycles > limit + 1e-8 or
            cycles*np.max(np.diff(t[order])) >= 1 or
            np.diff(np.r_[phases, phases[0]+1]).max() > .5 or
            np.linalg.cond(best.jac) > 1/np.sqrt(np.finfo(float).eps)):
        raise ValueError("Insufficient cycle coverage or unstable frequency.")
    # Fixed-frequency sine/cosine versus a mean (two added terms).
    # Screen chance peaks conservatively across the oversampled search grid.
    ratio = 2*best.cost / (v @ v)
    if ratio**((n-3)/2) * np.ceil(8*limit) >= .05:
        if training:
            raise ValueError("The frequency peak is not distinct from noise.")
        warnings.append("The frequency peak is not distinct from noise.")
    if any(abs(other.x[3]-cycles) > .5 and other.cost <= best.cost*np.exp(2/n)
           for other in solutions):
        raise ValueError("Competing frequencies are indistinguishable.")
    amplitude = scale*np.hypot(s, c)
    omega = 2*np.pi*cycles/span
    phase = (np.arctan2(c, s)-omega*origin+np.pi) % (2*np.pi)-np.pi
    # A distant X origin may lose phase digits when converting back to Bx+C.
    # Reject a displayed equation that cannot reproduce the centered solution.
    reconstructed = np.hypot(s, c)*np.sin(omega*x+phase) + d
    if np.max(abs(reconstructed-(v+best.fun))) > np.sqrt(np.finfo(float).eps):
        raise ValueError("The phase is unstable. Recenter the X coordinates.")
    return np.array([offset+scale*d, amplitude, omega, phase])


def fit(name, x, y, *, predict_at=None):
    degree = {"linear": 1, "quadratic": 2, "cubic": 3}.get(name, 1)
    if len(x) <= degree:
        raise ValueError(f"Needs at least {degree+1} distinct points.")
    logged = name in ("logarithmic", "power")
    if logged and x.min() <= 0:
        raise ValueError("Requires every X > 0.")
    transform = np.log if logged else np.asarray
    z = transform(x)
    # Retain significant digits of the variation even on a large offset.
    spread = np.ptp(y)
    offset_digits = np.log10(max(abs(y))) - np.log10(spread) if spread else 0
    digits = min(17, 9 + max(0, int(np.ceil(offset_digits))))
    grid = predict_at
    if grid is None and name != "sinusoidal":
        grid = np.unique(np.r_[x, np.linspace(x.min(), x.max(), 201)])
    extra = {"warnings": []}
    if name == "sinusoidal":
        coeff = sinusoid(x, y, predict_at is not None, extra["warnings"])
        d, a, b, c = coeff
        if predict_at is None:
            samples = max(201, int(np.ceil(24*b*np.ptp(x)/(2*np.pi)))+1)
            grid = np.unique(np.r_[x, np.linspace(x.min(), x.max(), samples)])
        fitted = d + a*np.sin(b*grid+c)
        equation = f"{d:.{digits}g} + {a:.9g} sin({b:.12g} x {c:+.9g})"
        extra["sinusoidal"] = dict(offset=d, amplitude=a, angular_frequency=b, phase=c,
                                   phase_shift=-c/b, period=2*np.pi/b, frequency=b/(2*np.pi))
        if not np.isfinite(list(extra["sinusoidal"].values())).all():
            raise ValueError("Periodic parameters exceed numerical range.")
    elif name in ("power", "exponential"):
        if y.min() <= 0:
            raise ValueError("Positive-amplitude models require every Y > 0.")
        # Center and scale before optimization. Log Y only supplies starting values.
        center, span = z.mean(), np.ptp(z)
        t = (z-center)/span
        initial = polynomial(t, np.log(y), 1).convert().coef
        def predict(p, v):
            return np.exp(p[0]+p[1]*v)
        solution = least_squares(lambda p: (predict(p, t)-y)/y.max(), initial, max_nfev=800)
        if not solution.success or np.linalg.matrix_rank(solution.jac) < 2:
            raise ValueError("No stable convergence.")
        a, b = solution.x
        slope = b/span
        amplitude = np.exp(a-slope*center)
        if amplitude == 0:
            raise ValueError("Amplitude underflow.")
        coeff = np.array([amplitude, slope])
        equation = (f"{amplitude:.{digits}g} x^({slope:.{digits}g})" if logged else
                    f"{amplitude:.{digits}g} exp({slope:.{digits}g} x)")
        fitted = predict(solution.x, (transform(grid)-center)/span)
        # Linear interpolation error is bounded by max |f''| * span² / 8.
        # For exp(a+b*t) on the unit interval, curvature below one ULP
        # cannot distinguish this fit from a line at the observed scale.
        if not logged and max(fitted)*b*b/8 <= np.spacing(max(y)):
            raise ValueError("Exponential curvature is below numerical resolution.")
    else:
        # Center Y so a large measurement offset cannot mask small variations.
        offset = y.mean()
        model = polynomial(z, y-offset, degree)
        coeff = model.convert().coef
        coeff[0] += offset
        term = "ln(x)" if logged else "x"
        equation = f"{coeff[0]:.{digits}g}" + "".join(
            f" {c:+.{digits}g} {term}" + (f"^{i}" if i > 1 else "")
            for i, c in enumerate(coeff[1:], 1))
        fitted = offset + model(transform(grid))
        reconstructed = np.polynomial.polynomial.polyval(transform(grid), coeff)
        tolerance = np.sqrt(np.finfo(float).eps)*np.ptp(y) + 8*np.spacing(max(abs(y)))
        if np.max(abs(reconstructed-fitted)) > tolerance:
            raise ValueError("Unstable coefficients. Rescale X.")
    if not np.isfinite(np.r_[coeff, fitted]).all():
        raise ValueError("Numerical range exceeded.")
    if predict_at is not None:
        return fitted
    residual = y-fitted[np.searchsorted(grid, x)]
    n, k = len(x), 5 if name == "sinusoidal" else degree+2
    metrics = errors(residual)
    exact = metrics["RMSE"] <= max(1e-12 * np.ptp(y), 4*np.spacing(max(abs(y))))
    baseline = errors(y-y.mean())["RMSE"] if np.ptp(y) else 0
    score = None
    if n > k+1 and not exact:
        score = aicc(n, k, metrics["RMSE"])
    return dict(name=name, coefficients=coeff.tolist(), equation="y = "+equation,
                metrics={"R²": 1-(metrics["RMSE"]/baseline)**2 if baseline else None,
                         **metrics, "AICc": score}, exact=bool(exact), parameters=k-1,
                residuals=residual.tolist(), line=np.column_stack((grid, fitted)).tolist(), **extra)


def structured(residuals):
    """Two-sided runs screen in X order, corrected across model families."""
    signs = residuals[residuals != 0] > 0
    n = len(signs)
    pos = np.count_nonzero(signs)
    neg = n - pos
    if min(pos, neg) < 10:  # normal approximation needs both signs represented
        return False
    runs = 1 + np.count_nonzero(np.diff(signs))
    mean = 1 + 2*pos*neg/n
    variance = (mean-1)*(mean-2)/(n-1)
    return abs(runs-mean)-.5 > NormalDist().inv_cdf(1-.05/(2*len(MODELS))) * np.sqrt(variance)


def validates(name, x, y):
    # Interleave sorted samples to check interpolation and both endpoints.
    # Each baseline uses only its training fold, just like the fitted model.
    predicted, baseline = np.empty_like(y), np.empty_like(y)
    folds = np.arange(len(y)) % 5
    for i in range(5):
        test = folds == i
        train = ~test
        predicted[test] = fit(name, x[train], y[train], predict_at=x[test])
        baseline[test] = y[train].mean()
    held_out, reference = errors(y-predicted), errors(y-baseline)
    return all(held_out[k] < reference[k] for k in reference)


def assess(item, x, y, baseline, y_resolution):
    """Advisory screens only. A failed validation fold cannot erase a full fit."""
    warnings = item["warnings"]
    if baseline is None:
        warnings.append("Too few observations or too little Y variation for a reliable comparison.")
        return
    if len(y) < item["parameters"] + 2:
        warnings.append("Possible overfitting. Too few observations for this many coefficients.")
        return
    if not item["exact"]:
        score = item["metrics"]["AICc"]
        if score is None:
            warnings.append("AICc is undefined for this sample size. Possible overfitting.")
        elif score + 2 >= baseline:
            warnings.append("Poor fit. AICc does not clearly improve on a constant baseline.")
        # Ignore raster rounding ties only in the runs test.
        residuals = np.asarray(item["residuals"])[np.argsort(x)]
        if structured(residuals[abs(residuals) > y_resolution/2]):
            warnings.append(PATTERN)
    if not warnings:
        order = np.argsort(x)
        if not validates(item["name"], x[order], y[order]):
            warnings.append("Possible overfitting. Held-out errors do not beat the constant baseline.")


def discover(values, models=None, *, y_resolution=0.):
    selected = MODELS if models is None else models
    values = np.asarray(values, dtype=float)
    result = dict(points=values.tolist(), ranked=[], unavailable={}, recommendation=None)
    n = len(values)
    reason = None
    if n < 2:
        reason = "At least two distinct observations are needed."
    else:
        x, y = values.T
        if np.any(np.diff(np.sort(x)) <= 8*np.spacing(max(abs(x)))):
            reason = "Repeated or indistinguishable X values. Use a single-valued curve with distinct X."
    if reason:
        return dict(result, note=reason, unavailable=dict.fromkeys(selected, reason))

    baseline = None
    note = "No reliable fit passed the recommendation checks."
    if n < 5:
        note = "At least five distinct observations are needed to recommend a model."
    elif np.ptp(y) <= 8*np.spacing(max(abs(y))):
        note = "Constant Y at measurement precision. A constant baseline suffices."
    else:
        baseline = aicc(n, 2, errors(y-y.mean())["RMSE"])

    failures = (ValueError, ArithmeticError, RuntimeError, np.linalg.LinAlgError)
    fitted = []
    for name in selected:
        try:
            with np.errstate(over="raise", invalid="raise", divide="raise"):
                item = fit(name, x, y)
        except failures as error:
            result["unavailable"][name] = str(error) or "Numerical fitting failed."
            continue
        fitted.append(item)
        try:
            with np.errstate(over="raise", invalid="raise", divide="raise"):
                assess(item, x, y, baseline, y_resolution)
        except failures as error:
            item["warnings"].append(f"Validation was unstable: {error}")

    candidates = [m for m in fitted if not m["warnings"]]
    exact = [m for m in candidates if m["exact"]]
    if exact:
        best = min(exact, key=lambda m: m["parameters"])
        note = ("Matches the observations to numerical precision with the fewest coefficients. "
                "AICc is undefined for effectively zero residual variance.")
        for model in exact:
            if model["parameters"] > best["parameters"]:
                model["warnings"].append("Possible overfitting. A simpler model is equally precise.")
    elif candidates:
        score = min(m["metrics"]["AICc"] for m in candidates)
        best = min((m for m in candidates if m["metrics"]["AICc"] <= score+2),
                   key=lambda m: (m["parameters"], m["metrics"]["AICc"]))
        note = ("Simplest fit within two AICc units of the best eligible score. "
                "It beats a constant baseline on AICc and on five-fold RMSE and MAE.")
    else:
        best = None

    def rank(model):
        score = model["metrics"]["AICc"]
        return (model is not best, bool(model["warnings"]), not model["exact"],
                score if score is not None else float("inf"), model["parameters"])

    ranked = sorted(fitted, key=rank)
    # Grade the advisory after selection so saved rankings remain reproducible.
    # Runs become sensitive with dense sampling. Use practical display thresholds
    # independent of sample count, with a peak guard for localized departures.
    for model in ranked:
        if PATTERN not in model["warnings"]:
            continue
        span = np.ptp(y)
        rmse = model["metrics"]["RMSE"]
        peak = max(map(abs, model["residuals"]))
        if rmse <= max(.001 * span, y_resolution) and peak <= max(.005 * span, 2 * y_resolution):
            model["warnings"].remove(PATTERN)
            model["residual_note"] = (
                f"Minor residual pattern (RMSE {rmse/span:.2%} of Y range). "
                "Excluded from automatic recommendation.")

    return dict(result, ranked=ranked, recommendation=best and best["name"],
                note=note+" Errors use original Y units. A fit does not establish predictive accuracy.")
