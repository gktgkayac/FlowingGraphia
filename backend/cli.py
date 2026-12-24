"""Local batch operations. Run python -m backend.cli --help."""
import argparse
import base64
import json
import sys
from pathlib import Path

from .digitization import Edit, digitize
from .dig import NOTICE, convert_dig, write_dig
from .exports import Export, export_text
from .extraction import process_preview
from .images import import_image, MAX_BYTES
from .processing import Settings
from .projects import validate_project, MAX_PROJECT
from .workspace import detect_axes


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=["inspect", "axes", "process", "digitize", "export", "import-dig", "export-dig", "extract-image"])
    parser.add_argument("source", type=Path, help="FGP or XML DIG for project operations, graph image for axes, process or digitize")
    parser.add_argument("--page", type=int, help="One-based page (default active or first)")
    parser.add_argument("--settings", type=Path, help="JSON extraction settings or export options")
    parser.add_argument("--axes", nargs=4, type=float, metavar=("XMIN","XMAX","YMIN","YMAX"),
                        help="Confirm detected Cartesian axes with these bounds for digitization")
    parser.add_argument("--calibration", type=Path, help="Calibration JSON instead of detected axes")
    parser.add_argument("--curve", action="append", help="Export this curve ID (repeatable)")
    parser.add_argument("-o", "--output", type=Path, help="New output file, otherwise stdout")
    parser.add_argument("--accept-loss",action="store_true",help=NOTICE)
    parser.add_argument("--format",choices=["csv","tsv","txt","json","gnuplot"],help="Override numerical export format")
    parser.add_argument("--precision",type=int,help="Export 1 to 17 significant digits")
    args = parser.parse_args(argv)
    try:
        project_op = args.operation not in ("axes","process","digitize")
        if args.source.stat().st_size > (MAX_PROJECT if project_op else MAX_BYTES):
            raise ValueError("Input exceeds file size limit.")
        if args.operation=="export-dig" and not args.accept_loss:
            raise ValueError(NOTICE+" Supply --accept-loss to continue.")
        if args.axes and args.calibration:
            raise ValueError("Choose one calibration method.")
        for path in (args.settings,args.calibration):
            if path and path.stat().st_size>65536:
                raise ValueError("Settings must fit in 64 KiB.")
        data = args.source.read_bytes()
        options = json.loads(args.settings.read_text(encoding="utf8")) if args.settings else {}
        if not isinstance(options, dict):
            raise ValueError("Expected a JSON settings object.")
        if args.operation=="export":
            if args.format:
                options["format"] = args.format
            if args.precision is not None:
                options["precision"] = args.precision
        if project_op:
            project = validate_project(convert_dig(data) if args.source.suffix.lower() == ".dig" else data)
            number = args.page if args.page is not None else project.number
            page = project.pages.get(str(number))
            if not page:
                raise ValueError("Choose a saved page.")
            if args.operation=="export-dig":
                print(NOTICE,file=sys.stderr)
                result = write_dig(project)
            elif args.operation=="import-dig":
                if args.source.suffix.lower()!=".dig":
                    raise ValueError("Select an XML .dig document.")
                result = project.model_dump_json()
            elif args.operation=="extract-image":
                result,_ = import_image(base64.b64decode(project.source),project.filename,number)
            elif args.operation == "inspect":
                result = dict(name=project.name, pages=list(project.pages), page=number,
                              systems=[s.name for s in page.systems],
                              curves=[dict(id=c.id, name=c.name, points=len(c.points))
                                      for c in page.drawing.curves])
            else:
                _, meta = import_image(base64.b64decode(project.source), project.filename, number)
                systems = {s.id:s.model_copy(update={k:meta[k] for k in ("width","height")})
                           for s in page.systems}
                curves = [c for c in page.drawing.curves if not args.curve or c.id in args.curve]
                if args.curve and len(curves) != len(set(args.curve)):
                    raise ValueError("Unknown curve ID.")
                if page.grid:
                    options.setdefault("grid", page.grid)
                request = Export.model_validate({**page.options.model_dump(), **options,
                                                 "systems": systems, "curves": curves}, extra="forbid")
                if request.extrapolate:
                    print("Warning: extrapolated values may be unreliable.", file=sys.stderr)
                result = export_text(request)
        else:
            png, meta = import_image(data, args.source.name, args.page if args.page is not None else 1)
            if args.operation == "axes":
                result = detect_axes(png)
            else:
                options.setdefault("method", "mask" if args.operation == "process" else "segment")
                settings = Settings.model_validate(options, extra="forbid")
                preview = process_preview(png, settings)
                if args.operation == "process":
                    result = base64.b64decode(preview["processed"].split(",")[1])
                else:
                    if not preview["paths"]:
                        raise ValueError(preview.get("warning", "Choose an extraction method."))
                    if args.calibration:
                        system = json.loads(args.calibration.read_text(encoding="utf8"))
                    elif args.axes:
                        a,b,c,d = args.axes
                        refs = [dict(x=x,y=y,a=u,b=v,slot=i) for i,((x,y),(u,v)) in
                                enumerate(zip(detect_axes(png), [(a,c),(b,c),(a,d)]))]
                        system = dict(mode="cartesian", name="Axes", points=refs)
                    else:
                        raise ValueError("Supply --calibration or --axes after checking the image.")
                    system.update(id="axes", width=meta["width"], height=meta["height"])
                    for i, p in enumerate(system["points"]):
                        p["slot"] = i
                    edit = Edit(action="extract", systems={"axes":system}, system="axes",
                                paths=preview["paths"], extraction=settings,
                                connect=settings.method not in ("match","points"))
                    drawing = digitize(edit)["history"].current.model_dump()
                    page = dict(systems=[system], active=0, drawing=drawing, filters=options)
                    raw = dict(version=1, name="Digitized", filename=args.source.name, number=meta["number"],
                               pages={str(meta["number"]):page}, source=base64.b64encode(data).decode())
                    result = validate_project(json.dumps(raw).encode()).model_dump_json()
        if not isinstance(result, (str,bytes)):
            result = json.dumps(result, indent=2)
        payload = result.encode() if isinstance(result,str) else result
        if args.output:
            if (args.output.suffix.lower()==".dig") != (args.operation=="export-dig"):
                raise ValueError("Use .dig output only with export-dig.")
            with args.output.open("xb") as stream:
                stream.write(payload)
        else:
            sys.stdout.buffer.write(payload)
    except (ValueError, ArithmeticError, OSError, AttributeError, TypeError, KeyError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
