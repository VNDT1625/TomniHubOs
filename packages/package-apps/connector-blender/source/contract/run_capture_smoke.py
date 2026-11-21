"""Headless contract tests of bounded screenshot transport and restoration.

Uses a simulated bpy render API; this does NOT certify the real Blender GPU API.
"""
import contextlib
import os
import pathlib
import sys
import tempfile
from types import SimpleNamespace

SOURCE = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SOURCE / "addon"))
from tomni_bridge.capture import render_preview, viewport_capture
from tomni_bridge.operations import Engine, ToolError


class ImageSettings:
    file_format = "PNG"
    quality = 90
    color_mode = "RGBA"


class Render:
    def __init__(self):
        self.filepath = "before.blend"
        self.resolution_x = 1920
        self.resolution_y = 1080
        self.resolution_percentage = 55
        self.image_settings = ImageSettings()
        self.engine = "BLENDER_EEVEE_NEXT"


class Scene:
    def __init__(self):
        self.name = "Scene"
        self.camera = SimpleNamespace(name="Camera", type="CAMERA")
        self.render = Render()


class Rotation:
    def copy(self):
        return Rotation()


class Region3D:
    def __init__(self):
        self.view_rotation = Rotation()
        self.view_perspective = "PERSP"


class Area:
    def __init__(self):
        self.type = "VIEW_3D"
        self.regions = [SimpleNamespace(type="WINDOW")]
        self.spaces = SimpleNamespace(active=SimpleNamespace(
            shading=SimpleNamespace(type="SOLID"), region_3d=Region3D()))


class Context:
    def __init__(self):
        self.scene = Scene()
        self.screen = SimpleNamespace(areas=[Area()])
        self.window = object()

    @contextlib.contextmanager
    def temp_override(self, **kwargs):
        assert set(kwargs) == {"window", "area", "region"}
        yield


class RenderOps:
    def __init__(self, context):
        self.context = context
        self.extra = 0

    def _write(self):
        with open(self.context.scene.render.filepath, "wb") as handle:
            handle.write(b"\xff\xd8\xff" + b"J" * self.extra + b"\xff\xd9")
        return {"FINISHED"}

    def render(self, *_args, **kwargs):
        assert kwargs["write_still"]
        return self._write()

    def opengl(self, *_args, **kwargs):
        assert kwargs["view_context"] and kwargs["write_still"]
        return self._write()


class FakeBpy:
    def __init__(self):
        self.context = Context()
        self.app = SimpleNamespace(background=False)
        self.data = SimpleNamespace(objects={"Camera": self.context.scene.camera})
        self.ops = SimpleNamespace(render=RenderOps(self.context))


def fail(action, code):
    try:
        action()
        raise AssertionError("expected " + code)
    except ToolError as error:
        assert error.code == code, (error.code, code)


def run():
    with tempfile.TemporaryDirectory(prefix="tomni-capture-smoke-") as folder:
        bpy = FakeBpy()
        policy = (SOURCE / "addon/tomni_bridge/ops-policy.json").read_bytes()
        engine = Engine(bpy, policy, roots=[{"kind": "data", "path": folder}])
        before = (bpy.context.scene.render.filepath, bpy.context.scene.render.resolution_x,
                  bpy.context.scene.render.image_settings.file_format,
                  bpy.context.scene.render.image_settings.quality,
                  bpy.context.screen.areas[0].spaces.active.shading.type,
                  bpy.context.screen.areas[0].spaces.active.region_3d.view_perspective)
        camera = render_preview(engine, {"camera": "Camera", "resolution": 160, "samples": 3})
        assert camera["mimeType"] == "image/jpeg" and camera["width"] == 160
        screenshot = viewport_capture(engine, {"views": ["camera"], "shading": "MATERIAL", "resolution": 160})
        assert len(screenshot["images"]) == 1 and screenshot["images"][0]["view"] == "camera"
        fail(lambda: viewport_capture(engine, {"views": ["python_script"]}), "BAD_REQUEST")
        bpy.ops.render.extra = 181 * 1024
        fail(lambda: render_preview(engine, {"resolution": 160}), "SIZE_LIMIT")
        bpy.ops.render.extra = 0
        bpy.app.background = True
        fail(lambda: viewport_capture(engine, {"views": ["camera"]}), "NO_VIEW3D_AREA")
        after = (bpy.context.scene.render.filepath, bpy.context.scene.render.resolution_x,
                 bpy.context.scene.render.image_settings.file_format,
                 bpy.context.scene.render.image_settings.quality,
                 bpy.context.screen.areas[0].spaces.active.shading.type,
                 bpy.context.screen.areas[0].spaces.active.region_3d.view_perspective)
        assert before == after, "capture left Blender settings changed"
        assert os.listdir(os.path.join(folder, "renders")) == [], "capture left temporary image on disk"
        print("TOMNY_CAPTURE_SMOKE_OK jpeg=bounded camera=ok viewport=ok cleanup=ok restore=ok")


if __name__ == "__main__":
    run()
