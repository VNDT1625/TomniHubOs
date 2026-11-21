"""Bounded image capture for the optional authenticated Tomny Blender Bridge.

The caller cannot choose a filesystem path. Blender renders to a temporary JPEG
inside the approved root; all scene/view settings are restored.
"""
import base64
import math
import os
import uuid


def reject(code):
    from .operations import ToolError
    raise ToolError(code)


def _render_file(engine, cap, draw, samples=None):
    bpy = engine.bpy
    root = next((x["path"] for x in engine.roots if x["kind"] == "data"), None)
    if root is None:
        reject("PATH_DENIED")
    if type(cap) is not int or not 32 <= cap <= 640:
        reject("BAD_REQUEST")
    folder = os.path.join(root, "renders")
    os.makedirs(folder, exist_ok=True)
    filepath = engine.path(os.path.join(folder, "tomni-" + uuid.uuid4().hex + ".jpg"),
                           "write", (".jpg",))
    scene = bpy.context.scene
    render = scene.render
    image_settings = render.image_settings
    old = (render.filepath, render.resolution_x, render.resolution_y,
           render.resolution_percentage, image_settings.file_format,
           image_settings.quality, image_settings.color_mode, scene.camera,
           scene.cycles.samples if render.engine == "CYCLES" else None)
    try:
        render.filepath = filepath
        render.resolution_x = cap
        render.resolution_y = cap
        render.resolution_percentage = 100
        image_settings.file_format = "JPEG"
        image_settings.quality = 65
        image_settings.color_mode = "RGB"
        if samples is not None and render.engine == "CYCLES":
            scene.cycles.samples = samples
        result = draw()
        if result is not None and "FINISHED" not in result:
            reject("OP_ERROR")
        if not os.path.isfile(filepath) or os.path.islink(filepath):
            reject("OP_ERROR")
        size = os.path.getsize(filepath)
        if size <= 0 or size > 180 * 1024:
            reject("SIZE_LIMIT")
        with open(filepath, "rb") as handle:
            payload = handle.read(180 * 1024 + 1)
        if len(payload) != size:
            reject("SIZE_LIMIT")
        return {"mimeType": "image/jpeg", "data": base64.b64encode(payload).decode("ascii"),
                "width": cap, "height": cap}
    finally:
        (render.filepath, render.resolution_x, render.resolution_y,
         render.resolution_percentage, image_settings.file_format,
         image_settings.quality, image_settings.color_mode,
         scene.camera) = old[:8]
        if old[8] is not None:
            scene.cycles.samples = old[8]
        try:
            os.unlink(filepath)
        except FileNotFoundError:
            pass


def render_preview(engine, args):
    if not isinstance(args, dict) or set(args) - {"camera", "resolution", "samples"}:
        reject("BAD_REQUEST")
    bpy = engine.bpy
    scene = bpy.context.scene
    cap = args.get("resolution", 320)
    samples = args.get("samples", 16)
    if type(samples) is not int or not 1 <= samples <= 32:
        reject("BAD_REQUEST")
    camera = scene.camera
    if "camera" in args:
        camera = bpy.data.objects.get(args["camera"])
        if camera is None or camera.type != "CAMERA":
            reject("OP_NOT_FOUND")
    if camera is None:
        reject("OP_POLL_FAILED")
    def draw():
        scene.camera = camera
        return bpy.ops.render.render("EXEC_DEFAULT", write_still=True)
    result = _render_file(engine, cap, draw, samples=samples)
    result["camera"] = camera.name
    return result


def viewport_capture(engine, args):
    if not isinstance(args, dict) or set(args) - {"views", "resolution", "shading"}:
        reject("BAD_REQUEST")
    bpy = engine.bpy
    if bpy.app.background:
        reject("NO_VIEW3D_AREA")
    context = bpy.context
    if context.screen is None or context.window is None:
        reject("NO_VIEW3D_AREA")
    area = next((a for a in context.screen.areas if a.type == "VIEW_3D"), None)
    if area is None:
        reject("NO_VIEW3D_AREA")
    region = next((region for region in area.regions if region.type == "WINDOW"), None)
    if region is None:
        reject("NO_VIEW3D_AREA")
    views = args.get("views") or ["camera"]
    if not isinstance(views, list) or not 1 <= len(views) <= 4 or \
            any(view not in ("front", "side", "top", "camera") for view in views):
        reject("BAD_REQUEST")
    cap = args.get("resolution", 320)
    if type(cap) is not int or not 32 <= cap <= 640:
        reject("BAD_REQUEST")
    shading = args.get("shading", "SOLID")
    if shading not in ("SOLID", "WIREFRAME", "MATERIAL", "RENDERED"):
        reject("BAD_REQUEST")
    space = area.spaces.active
    old_shading = space.shading.type
    region3d = space.region_3d
    old_rot = region3d.view_rotation.copy()
    old_projection = region3d.view_perspective
    results = []
    try:
        space.shading.type = shading
        for view in views:
            if view != "camera":
                from mathutils import Euler
                rotations = {"front": (math.pi / 2, 0, 0),
                             "side": (math.pi / 2, 0, math.pi / 2),
                             "top": (0, 0, 0)}
                region3d.view_rotation = Euler(rotations[view], "XYZ").to_quaternion()
                region3d.view_perspective = "ORTHO"
            else:
                if context.scene.camera is None:
                    reject("OP_POLL_FAILED")
                region3d.view_perspective = "CAMERA"
            def draw():
                with context.temp_override(window=context.window, area=area, region=region):
                    return bpy.ops.render.opengl("EXEC_DEFAULT", write_still=True, view_context=True)
            frame = _render_file(engine, cap, draw)
            frame["view"] = view
            results.append(frame)
    finally:
        region3d.view_rotation = old_rot
        region3d.view_perspective = old_projection
        space.shading.type = old_shading
    return {"images": results}
