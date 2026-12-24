"""Bounded numeric Cartesian interchange with Engauge XML documents."""
import base64
import json
import re
from xml.etree import ElementTree as ET

from .calibration import Calibration, calibrate
from .digitization import COLORS
from .images import MAX_BYTES, import_image

LIMIT = 40*1024*1024
COLORS_XML = {"Blue":"#0000ff","Green":"#008000","Black":"#000000","Red":"#ff0000",
              "Cyan":"#00ffff","Magenta":"#ff00ff","Yellow":"#ffff00"}
SHAPES = {"Cross":"plus","Diamond":"diamond","X":"cross","Triangle2":"triangle","Square":"square"}


def xy(point, tag):
    return [float(point.find(tag).attrib[key]) for key in ("X","Y")]


def read_system(node, index, w, h, curves):
    coords = node.find("Coords").attrib
    if coords["TypeString"] != "Cartesian" or any(coords[k] != "0" for k in ("UnitsX","UnitsY")):
        raise ValueError("Only numeric Cartesian DIG systems are supported.")
    scales = [{"0":"linear","1":"log"}[coords[k]] for k in ("ScaleXTheta","ScaleYRadius")]
    axes = node.findall("./Curve[@CurveName='Axes']/CurvePoints/Point")
    if len(axes)==4 and sum(p.get("IsXOnly")=="True" for p in axes)==2:
        axes.sort(key=lambda p:p.get("IsXOnly")!="True")
        mode = "floating"
    elif len(axes)==3:
        mode = "cartesian"
    else:
        raise ValueError("DIG needs three XY references or two X and two Y ticks.")
    refs = []
    for slot,p in enumerate(axes):
        x,y = xy(p,"PositionScreen")
        a,b = xy(p,"PositionGraph")
        refs.append(dict(slot=slot,x=x,y=y,a=a,b=b))
    key = f"axes-{index}"
    config = dict(id=key,name=f"Imported axes {index}",mode=mode,points=refs,sx=scales[0],sy=scales[1])
    calibrate(Calibration(**config,width=w,height=h))
    graphs = node.find("CurvesGraphs").findall("Curve")
    if len(node.findall(".//Curve")) != len(graphs)+1:
        raise ValueError("Additional DIG curve types are unsupported.")
    for graph in graphs:
        style = graph.find("CurveStyle/LineStyle")
        marker = graph.find("CurveStyle/PointStyle")
        function = style.get("ConnectAsString","").startswith("Function")
        points = sorted(graph.find("CurvePoints").findall("Point"),key=lambda p:int(p.get("Ordinal")))
        color = COLORS_XML.get(marker.get("ColorString"),COLORS[len(curves)%len(COLORS)])
        curves.append(dict(id=f"dig-{len(curves)+1}",name=graph.attrib["CurveName"],system=key,color=color,
                           marker=SHAPES.get(marker.get("ShapeString"),"circle"),
                           size=min(20,max(4,round(float(marker.get("Radius","5"))*2))),
                           stroke=min(6,max(1,int(style.get("Width","1")))),
                           kind="function" if function else "relation",lines=style.get("Width")!="0",
                           points=[xy(p,"PositionScreen") for p in points]))
    return config


def convert_dig(raw):
    if len(raw)>LIMIT or raw.count(b"<")>150000 or b"\x00" in raw:
        raise ValueError("Unsupported binary or oversized DIG.")
    xml = raw.decode("utf-8-sig")
    if re.search(r"<!(?!DOCTYPE engauge>|\[CDATA\[)",xml):
        raise ValueError("Unsupported XML declarations in DIG.")
    try:
        root = ET.fromstring(xml)
        nodes = root.findall("CoordSystem")
        if root.tag!="Document" or not 1<=len(nodes)<=200 or len(root.findall("Image"))!=1:
            raise ValueError("Expected one DIG image and Cartesian coordinate systems.")
        image = root.find("Image")
        blob = base64.b64decode("".join(image.text.split()),validate=True)
        if not blob.startswith(b"\x00\x00\x00\x01\x89PNG\r\n\x1a\n") or len(blob)-4>MAX_BYTES:
            raise ValueError("Expected an embedded PNG in DIG.")
        png = blob[4:]
        w,h = int(image.get("Width")),int(image.get("Height"))
        if (w,h)!=(int.from_bytes(png[16:20],"big"),int.from_bytes(png[20:24],"big")):
            raise ValueError("DIG image dimensions disagree.")
        curves = []
        systems = [read_system(node,i,w,h,curves) for i,node in enumerate(nodes,1)]
        if len(root.findall(".//Point")) != sum(len(s["points"]) for s in systems)+sum(len(c["points"]) for c in curves):
            raise ValueError("Unrecognized DIG point structure.")
    except (ET.ParseError,KeyError,TypeError,AttributeError,ArithmeticError,LookupError) as error:
        raise ValueError("Malformed or unsupported Engauge XML DIG.") from error
    page = dict(systems=systems,active=0,drawing=dict(curves=curves))
    # All callers pass the conversion through validate_project for full image and bounds checks.
    return json.dumps(dict(name="Engauge import",version=1,number=1,filename="engauge.png",
                           source=base64.b64encode(png).decode(),pages={"1":page})).encode()


NOTICE = ("DIG transfers the rendered image, calibration, curve names and points. "
          "Styles are approximated and lines are straight. Guides, grid, unit labels, "
          "settings, extraction history and analyses stay in FGP.")


def write_dig(project):
    page = project.pages[str(project.number)]
    if len(project.pages)!=1 or len(page.systems)!=1 or page.measurements:
        raise ValueError("DIG export requires one page, one system and no measurements. Keep the FGP original.")
    system = page.systems[0]
    if system.mode!="cartesian" or system.sx!="linear" or system.sy!="linear":
        raise ValueError("DIG export requires a linear three-reference Cartesian system.")
    png,meta = import_image(base64.b64decode(project.source),project.filename,project.number)
    if meta["count"]!=1 or len(png)>MAX_BYTES:
        raise ValueError("DIG needs a single image with rendered PNG up to 25 MiB.")
    w,h = meta["width"],meta["height"]
    calibrate(system.model_copy(update=dict(width=w,height=h)))
    curves = page.drawing.curves
    names = {"axes"}
    if sum(len(c.points) for c in curves)>25000 or len(curves)>200:
        raise ValueError("DIG export supports up to 200 curves and 25,000 points.")
    for c in curves:
        if c.system!=system.id or c.breaks:
            raise ValueError("DIG cannot preserve missing calibrations or disconnected paths.")
        if not c.name.strip() or c.name.casefold() in names or re.search(r"[\x00-\x1f\ufffe\uffff]",c.name):
            raise ValueError("Choose unique printable curve names. Axes is reserved.")
        names.add(c.name.casefold())

    root = ET.Element("Document",VersionNumber="12.0",AxesPointsRequired="0")
    add = ET.SubElement
    add(root,"Image",Width=str(w),Height=str(h)).text = "IMAGE_DATA"
    node = add(root,"CoordSystem")
    add(node,"General",CursorSize="3",ExtraPrecision="1")
    add(node,"Coords",Type="0",TypeString="Cartesian",Coords="0",ScaleXTheta="0",ScaleXThetaString="Linear",
        ScaleYRadius="0",ScaleYRadiusString="Linear",UnitsX="0",UnitsXString="Number",UnitsY="0",
        UnitsYString="Number",UnitsTheta="0",UnitsRadius="0",UnitsDate="3",UnitsTime="2")
    add(node,"DigitizeCurve",CursorInnerRadius="5",CursorLineWidth="2",CursorSize="1",CursorStandardCross="True")
    export = add(node,"Export",PointsSelectionFunctions="1",PointsIntervalFunctions="10",
                 PointsIntervalUnitsFunctions="1",PointsSelectionRelations="0",PointsIntervalUnitsRelations="1",
                 PointsIntervalRelations="10",LayoutFunctions="0",Delimiter="0",OverrideCsvTsv="False",
                 ExtrapolateOutsideEndpoints="False",Header="1",XLabel="x")
    add(export,"CurveNamesNotExported")
    add(node,"AxesChecker",Mode="1",Seconds="3",LineColor="6")
    add(node,"GridDisplay",Stable="False",DisableX="0",DisableY="0",Color="0",
        CountX="2",CountY="2",StartX="0",StartY="0",StepX="1",StepY="1",StopX="1",StopY="1")
    add(node,"GridRemoval",Stable="False",DefinedGridLines="False",CloseDistance="10",
        CoordDisableX="0",CoordDisableY="0",CountX="2",CountY="2",StartX="0",StartY="0",
        StepX="1",StepY="1",StopX="1",StopY="1")
    add(node,"PointMatch",PointSize="48",ColorAccepted="4",ColorCandidate="7",ColorRejected="6")
    add(node,"Segments",PointSeparation="25",MinLength="2",FillCorners="False",LineWidth="4",LineColor="4")

    total = 3+sum(len(c.points) for c in curves)
    serial = 0
    def emit(parent,curve=None):
        nonlocal serial
        axis = curve is None
        name = "Axes" if axis else curve.name
        branch = add(parent,"Curve",CurveName=name)
        add(branch,"ColorFilter",CurveName=name,Mode="2",ModeString="Intensity",IntensityLow="0",
            IntensityHigh="50",ForegroundLow="0",ForegroundHigh="10",HueLow="180",HueHigh="360",
            SaturationLow="50",SaturationHigh="100",ValueLow="0",ValueHigh="50")
        style = add(branch,"CurveStyle",CurveName=name)
        code,connect = ("4","ConnectSkipForAxisCurve") if axis else (
            ("1","FunctionStraight") if curve.kind=="function" else ("3","RelationStraight"))
        add(style,"LineStyle",ConnectAs=code,ConnectAsString=connect,Width="0" if axis or not curve.lines else str(curve.stroke),
            Color="8" if axis else "1",ColorString="Transparent" if axis else "Blue")
        shape = ("1","Cross") if axis else {"diamond":("2","Diamond"),"cross":("5","X"),
            "triangle":("7","Triangle2")}.get(curve.marker,("1","Cross"))
        add(style,"PointStyle",Shape=shape[0],ShapeString=shape[1],Radius="10" if axis else str(curve.size//2),
            LineWidth="1",Color="6" if axis else "1",ColorString="Red" if axis else "Blue")
        points = add(branch,"CurvePoints")
        for i,p in enumerate(system.points if axis else curve.points):
            serial += 1
            x,y = (p.x,p.y) if axis else p
            point = add(points,"Point",Identifier=f"{name}\tpoint\t{serial}",Ordinal=str(i+int(axis)),
                        IsAxisPoint=str(axis),IsXOnly="False",Index=str(total+1))
            add(point,"PositionScreen",X=str(x),Y=str(y))
            if axis:
                add(point,"PositionGraph",X=str(float(p.a)),Y=str(float(p.b)))
    emit(node)
    graphs = add(node,"CurvesGraphs")
    for c in curves:
        emit(graphs,c)
    ET.indent(root)
    encoded = base64.b64encode(b"\0\0\0\1"+png)
    xml = ET.tostring(root,encoding="utf-8").replace(b"IMAGE_DATA",b"<![CDATA["+encoded+b"]]>",1)
    data = b'<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE engauge>\n'+xml
    if len(data)>LIMIT or data.count(b"<")>150000:
        raise ValueError("DIG exceeds interchange limits.")
    return data
