"""
HELIOS RIFT — Blender 5.3.1 Hard-Sci-Fi Asset Builder
Builds two movie-grade assets:
  1. ship (target 8,000-18,000 tris, Blender +Y forward -> glTF/Three.js -Z forward)
  2. ring_module (target <= 12,000 tris, Dyson ring modular wreckage arc segment)

Usage:
  blender --background --python build_assets.py -- --render-only
  blender --background --python build_assets.py -- --export
"""
import os
import sys
import math
import bpy
import bmesh
from mathutils import Vector, Matrix, Euler

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_DIR = os.path.dirname(SCRIPT_DIR)
TEX_DIR = os.path.join(SCRIPT_DIR, "textures")
RENDER_DIR = os.path.join(PROJECT_DIR, "preview_renders")
MODEL_DIR = os.path.join(PROJECT_DIR, "public", "models")

sys.path.insert(0, SCRIPT_DIR)
import make_textures


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_image_material(name, albedo_path=None, rough_path=None, normal_path=None,
                        base_color=(0.7, 0.7, 0.7, 1.0), metallic=0.0, roughness=0.5,
                        normal_strength=0.65, emission_color=None, emission_strength=0.0,
                        coat_weight=0.0, coat_roughness=0.1, ior=1.45):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (600, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (220, 0)
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    bsdf.inputs["Base Color"].default_value = base_color
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["IOR"].default_value = ior
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat_weight
        bsdf.inputs["Coat Roughness"].default_value = coat_roughness

    if emission_color is not None and emission_strength > 0.0:
        bsdf.inputs["Emission Color"].default_value = (*emission_color, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength

    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    tex_coord.location = (-750, 0)
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.location = (-560, 0)
    nt.links.new(tex_coord.outputs["UV"], mapping.inputs["Vector"])

    if albedo_path and os.path.exists(albedo_path):
        img = bpy.data.images.load(albedo_path, check_existing=True)
        img.colorspace_settings.name = 'sRGB'
        img.pack()
        node = nt.nodes.new("ShaderNodeTexImage")
        node.image = img
        node.location = (-260, 260)
        nt.links.new(mapping.outputs["Vector"], node.inputs["Vector"])
        nt.links.new(node.outputs["Color"], bsdf.inputs["Base Color"])

    if rough_path and os.path.exists(rough_path):
        img = bpy.data.images.load(rough_path, check_existing=True)
        img.colorspace_settings.name = 'Non-Color'
        img.pack()
        node = nt.nodes.new("ShaderNodeTexImage")
        node.image = img
        node.location = (-260, -20)
        nt.links.new(mapping.outputs["Vector"], node.inputs["Vector"])
        nt.links.new(node.outputs["Color"], bsdf.inputs["Roughness"])

    if normal_path and os.path.exists(normal_path):
        img = bpy.data.images.load(normal_path, check_existing=True)
        img.colorspace_settings.name = 'Non-Color'
        img.pack()
        node = nt.nodes.new("ShaderNodeTexImage")
        node.image = img
        node.location = (-260, -320)
        nt.links.new(mapping.outputs["Vector"], node.inputs["Vector"])
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nmap.location = (0, -320)
        nmap.inputs["Strength"].default_value = normal_strength
        nt.links.new(node.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def build_materials():
    mats = {}
    mats["ceramic"] = make_image_material(
        "Mat_CeramicWhite",
        albedo_path=os.path.join(TEX_DIR, "ceramic_albedo.png"),
        rough_path=os.path.join(TEX_DIR, "ceramic_rough.png"),
        normal_path=os.path.join(TEX_DIR, "ceramic_normal.png"),
        metallic=0.06,
        normal_strength=0.72,
        coat_weight=0.14,
        coat_roughness=0.32,
    )
    mats["titanium"] = make_image_material(
        "Mat_DarkTitanium",
        albedo_path=os.path.join(TEX_DIR, "titanium_albedo.png"),
        rough_path=os.path.join(TEX_DIR, "titanium_rough.png"),
        normal_path=os.path.join(TEX_DIR, "titanium_normal.png"),
        metallic=0.78,
        normal_strength=0.75,
    )
    mats["orange"] = make_image_material(
        "Mat_HazardOrange",
        albedo_path=os.path.join(TEX_DIR, "orange_albedo.png"),
        rough_path=os.path.join(TEX_DIR, "orange_rough.png"),
        metallic=0.12,
    )
    mats["heatshield"] = make_image_material(
        "Mat_HeatShield",
        albedo_path=os.path.join(TEX_DIR, "heatshield_albedo.png"),
        rough_path=os.path.join(TEX_DIR, "heatshield_rough.png"),
        normal_path=os.path.join(TEX_DIR, "heatshield_normal.png"),
        metallic=0.22,
        normal_strength=0.85,
    )
    mats["canopy"] = make_image_material(
        "Mat_CanopyGlass",
        base_color=(0.06, 0.14, 0.24, 1.0),
        metallic=0.85,
        roughness=0.06,
        coat_weight=1.0,
        coat_roughness=0.03,
        ior=1.72,
    )
    mats["nozzle_hot"] = make_image_material(
        "Mat_NozzleAlloy",
        base_color=(0.30, 0.32, 0.36, 1.0),
        metallic=0.90,
        roughness=0.28,
    )
    mats["emissive_ion"] = make_image_material(
        "Mat_EmissiveIon",
        base_color=(0.25, 0.80, 1.0, 1.0),
        metallic=0.0,
        roughness=0.15,
        emission_color=(0.20, 0.78, 1.0),
        emission_strength=3.6,
    )
    mats["emissive_amber"] = make_image_material(
        "Mat_EmissiveAmber",
        base_color=(1.0, 0.62, 0.22, 1.0),
        metallic=0.0,
        roughness=0.2,
        emission_color=(1.0, 0.56, 0.16),
        emission_strength=3.0,
    )
    mats["emissive_nav_port"] = make_image_material(
        "Mat_EmissiveNavPort",
        base_color=(1.0, 0.36, 0.12, 1.0),
        metallic=0.0,
        roughness=0.2,
        emission_color=(1.0, 0.34, 0.10),
        emission_strength=2.8,
    )
    mats["emissive_nav_stbd"] = make_image_material(
        "Mat_EmissiveNavStbd",
        base_color=(0.20, 0.82, 1.0, 1.0),
        metallic=0.0,
        roughness=0.2,
        emission_color=(0.20, 0.82, 1.0),
        emission_strength=2.8,
    )
    mats["ring_armor"] = make_image_material(
        "Mat_RingArmor",
        albedo_path=os.path.join(TEX_DIR, "ring_armor_albedo.png"),
        rough_path=os.path.join(TEX_DIR, "ring_armor_rough.png"),
        normal_path=os.path.join(TEX_DIR, "ring_armor_normal.png"),
        metallic=0.58,
        normal_strength=0.80,
    )
    mats["solar"] = make_image_material(
        "Mat_SolarPanel",
        base_color=(0.04, 0.07, 0.13, 1.0),
        metallic=0.78,
        roughness=0.18,
        coat_weight=0.55,
        coat_roughness=0.12,
    )
    return mats


def new_mesh_obj(name, bm, mat, col, smooth=False, box_uv_scale=0.35):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    # Assign clean box-projected UVs directly in bmesh (zero external mode switching!)
    uv_layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                u, v = co.x * box_uv_scale, co.y * box_uv_scale
            elif ax >= ay:
                u, v = co.y * box_uv_scale, co.z * box_uv_scale
            else:
                u, v = co.x * box_uv_scale, co.z * box_uv_scale
            loop[uv_layer].uv = (u, v)

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    if smooth:
        for p in mesh.polygons:
            p.use_smooth = True
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    col.objects.link(obj)
    return obj


def add_beveled_loft(bm, sections, cap_start=True, cap_end=True):
    """sections: list of list of Vector (same ring vertex count)."""
    rings = []
    for sec in sections:
        ring = [bm.verts.new(p) for p in sec]
        rings.append(ring)
    n = len(rings[0])
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for j in range(n):
            jn = (j + 1) % n
            bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
    if cap_start:
        bm.faces.new(rings[0][::-1])
    if cap_end:
        bm.faces.new(rings[-1])


def bevel_bm(bm, offset=0.025, segments=2, angle_limit=math.radians(32)):
    edges = [e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0.0) > angle_limit]
    if edges:
        bmesh.ops.bevel(
            bm,
            geom=edges,
            offset=offset,
            segments=segments,
            affect='EDGES',
            clamp_overlap=True,
        )


def make_mirror_box(bm, center, size, rot_euler=(0, 0, 0), mirror_x=True, bevel=0.02, segs=2):
    sx, sy, sz = size
    sides = [1, -1] if (mirror_x and abs(center[0]) > 1e-4) else [1]
    for s in sides:
        temp = bmesh.new()
        bmesh.ops.create_cube(temp, size=1.0)
        bmesh.ops.scale(temp, vec=(sx, sy, sz), verts=temp.verts)
        if bevel > 0:
            bevel_bm(temp, offset=min(bevel, min(sx, sy, sz) * 0.25), segments=segs)
        rx, ry, rz = rot_euler
        rot = Euler((rx, ry * s, rz * s), 'XYZ').to_matrix().to_4x4()
        trans = Matrix.Translation((center[0] * s, center[1], center[2]))
        bmesh.ops.transform(temp, matrix=trans @ rot, verts=temp.verts)
        # Merge into bm
        vert_map = {v: bm.verts.new(v.co) for v in temp.verts}
        for f in temp.faces:
            verts = [vert_map[v] for v in f.verts]
            bm.faces.new(verts)
        temp.free()


def make_mirror_cylinder(bm, center, r1, r2, depth, segs=28, rot_euler=(0, 0, 0), mirror_x=True, cap=True):
    sides = [1, -1] if (mirror_x and abs(center[0]) > 1e-4) else [1]
    for s in sides:
        temp = bmesh.new()
        bmesh.ops.create_cone(
            temp,
            cap_ends=cap,
            cap_tris=False,
            segments=segs,
            radius1=r1,
            radius2=r2,
            depth=depth,
        )
        rx, ry, rz = rot_euler
        rot = Euler((rx, ry * s, rz * s), 'XYZ').to_matrix().to_4x4()
        trans = Matrix.Translation((center[0] * s, center[1], center[2]))
        bmesh.ops.transform(temp, matrix=trans @ rot, verts=temp.verts)
        vert_map = {v: bm.verts.new(v.co) for v in temp.verts}
        for f in temp.faces:
            bm.faces.new([vert_map[v] for v in f.verts])
        temp.free()


def add_prism_strip(bm, profile_2d_left, thickness_z, bevel=0.02, mirror_x=True, z_offset=0.0, slope_y=0.0, segs=2):
    """Builds a beveled airfoil/wing/plate extruded along Z from an ordered list of (x, y) coords."""
    sides = [1, -1] if mirror_x else [1]
    for s in sides:
        temp = bmesh.new()
        bot = []
        top = []
        for x, y, z0, t in profile_2d_left:
            bot.append(temp.verts.new((x * s, y, z0 + z_offset - t * 0.5)))
            top.append(temp.verts.new((x * s, y, z0 + z_offset + t * 0.5)))
        n = len(profile_2d_left)
        for i in range(n):
            inext = (i + 1) % n
            if s > 0:
                temp.faces.new((bot[i], bot[inext], top[inext], top[i]))
            else:
                temp.faces.new((bot[inext], bot[i], top[i], top[inext]))
        if s > 0:
            temp.faces.new(top)
            temp.faces.new(bot[::-1])
        else:
            temp.faces.new(top[::-1])
            temp.faces.new(bot)
        bmesh.ops.recalc_face_normals(temp, faces=temp.faces)
        if bevel > 0:
            bevel_bm(temp, offset=bevel, segments=segs, angle_limit=math.radians(28))
        vert_map = {v: bm.verts.new(v.co) for v in temp.verts}
        for f in temp.faces:
            bm.faces.new([vert_map[v] for v in f.verts])
        temp.free()


def build_ship(mats, col):
    """
    Ranger / Space Shuttle / Hard-Sci-Fi Recon Craft.
    Coordinate system in Blender: +Y is NOSE FORWARD, +Z is UP, +X is STARBOARD.
    When exported via glTF (export_yup=True), Blender +Y becomes Three.js -Z!
    Length ~ 7.8m, Wingspan ~ 6.6m, Height ~ 1.85m.
    """
    objs = []

    def octagon_section(y, w_bot, w_mid, w_top, z_bot, z_chine, z_shld, z_top):
        # 8-vertex symmetric lifting-body cross-section (CCW looking from +Y? Order consistent for loft)
        return [
            Vector((0.0, y, z_bot)),
            Vector((w_bot, y, z_bot + 0.02)),
            Vector((w_mid, y, z_chine)),
            Vector((w_top * 1.18, y, z_shld)),
            Vector((w_top, y, z_top)),
            Vector((-w_top, y, z_top)),
            Vector((-w_top * 1.18, y, z_shld)),
            Vector((-w_mid, y, z_chine)),
            Vector((-w_bot, y, z_bot + 0.02)),
        ]

    # 1. MAIN FUSELAGE (Mat_CeramicWhite) — sleek lifting-body wedge
    bm = bmesh.new()
    fuse_sections = [
        # Tail bulkhead y=-3.25
        octagon_section(-3.25, 1.05, 1.48, 0.72, -0.34, -0.05, 0.42, 0.68),
        octagon_section(-2.10, 1.12, 1.56, 0.76, -0.38, -0.06, 0.48, 0.76),
        octagon_section(-0.60, 1.16, 1.62, 0.74, -0.40, -0.08, 0.50, 0.80),
        octagon_section(0.75,  1.05, 1.48, 0.64, -0.38, -0.09, 0.44, 0.74),
        octagon_section(1.85,  0.86, 1.20, 0.48, -0.34, -0.10, 0.32, 0.54),
        octagon_section(2.90,  0.58, 0.82, 0.30, -0.26, -0.11, 0.16, 0.32),
        octagon_section(3.65,  0.30, 0.44, 0.14, -0.19, -0.10, 0.05, 0.14),
        octagon_section(3.98,  0.14, 0.21, 0.06, -0.14, -0.08, -0.01, 0.05),
    ]
    add_beveled_loft(bm, fuse_sections)
    bevel_bm(bm, offset=0.035, segments=2, angle_limit=math.radians(24))

    # Raised dorsal spine fairing running aft from cockpit
    spine_secs = [
        [Vector((-0.34, -3.10, 0.62)), Vector((0.34, -3.10, 0.62)),
         Vector((0.26, -3.10, 0.96)), Vector((-0.26, -3.10, 0.96))],
        [Vector((-0.44, -1.60, 0.68)), Vector((0.44, -1.60, 0.68)),
         Vector((0.32, -1.60, 1.04)), Vector((-0.32, -1.60, 1.04))],
        [Vector((-0.48,  0.20, 0.68)), Vector((0.48,  0.20, 0.68)),
         Vector((0.38,  0.20, 0.96)), Vector((-0.38,  0.20, 0.96))],
        [Vector((-0.46,  0.90, 0.60)), Vector((0.46,  0.90, 0.60)),
         Vector((0.34,  0.90, 0.82)), Vector((-0.34,  0.90, 0.82))],
    ]
    bm_spine = bmesh.new()
    add_beveled_loft(bm_spine, spine_secs)
    bevel_bm(bm_spine, offset=0.025, segments=2)
    objs.append(new_mesh_obj("Ship_DorsalSpine", bm_spine, mats["ceramic"], col, smooth=True, box_uv_scale=0.35))

    # Upper fuselage armored fairing panels (subtle stepped sci-fi silhouette breaks)
    make_mirror_box(bm, (0.72, -1.45, 0.60), (0.68, 2.35, 0.16), rot_euler=(0.0, 0.28, -0.04), bevel=0.022, segs=2)
    make_mirror_box(bm, (0.58, 0.45, 0.56), (0.48, 1.35, 0.13), rot_euler=(0.0, 0.34, -0.10), bevel=0.018, segs=2)

    # Dorsal forward avionics hatch collar
    make_mirror_box(bm, (0.0, -0.80, 1.02), (0.56, 0.92, 0.08), mirror_x=False, bevel=0.016, segs=2)
    make_mirror_box(bm, (0.0, -2.05, 0.97), (0.46, 0.72, 0.07), mirror_x=False, bevel=0.015, segs=2)

    # Forward nose sensor cap collar
    make_mirror_box(bm, (0.0, 3.60, -0.02), (0.46, 0.56, 0.20), mirror_x=False, bevel=0.025, segs=2)

    # COMPOUND DELTA-SWEPT WINGS (ceramic upper armor)
    main_wing_prof = [
        (1.22,  1.25, -0.08, 0.24),
        (1.88, -0.25, -0.10, 0.20),
        (3.26, -1.90, -0.14, 0.14),
        (3.38, -2.52, -0.16, 0.11),
        (2.42, -2.68, -0.12, 0.15),
        (1.25, -2.98, -0.08, 0.26),
    ]
    add_prism_strip(bm, main_wing_prof, 0.0, bevel=0.024, mirror_x=True, z_offset=0.02, segs=2)

    # Forward strake / canard-like chine flare
    strake_prof = [
        (0.76,  2.70, -0.11, 0.14),
        (1.42,  1.10, -0.09, 0.20),
        (1.25,  0.40, -0.08, 0.24),
        (0.84,  1.50, -0.09, 0.19),
    ]
    add_prism_strip(bm, strake_prof, 0.0, bevel=0.02, mirror_x=True, z_offset=0.0, segs=2)

    # Upper wing stepped panel blister
    wing_plate_prof = [
        (1.48,  0.15,  0.02, 0.09),
        (2.70, -1.55, -0.04, 0.07),
        (2.86, -2.28, -0.06, 0.06),
        (1.48, -2.58,  0.01, 0.09),
    ]
    add_prism_strip(bm, wing_plate_prof, 0.0, bevel=0.014, mirror_x=True, z_offset=0.06, segs=2)

    # Canted twin dorsal tail stabilizers (ceramic main fin)
    for s in (1, -1):
        temp = bmesh.new()
        fin_pts_bot = [
            Vector((0.0, -1.55, 0.0)),
            Vector((0.0, -3.10, 0.0)),
            Vector((0.0, -3.26, 0.0)),
        ]
        # Build airfoil box
        v = [
            temp.verts.new((-0.07, -1.55, 0.0)),
            temp.verts.new(( 0.07, -1.55, 0.0)),
            temp.verts.new(( 0.08, -3.05, 0.0)),
            temp.verts.new((-0.08, -3.05, 0.0)),
            temp.verts.new((-0.035, -2.50, 1.18)),
            temp.verts.new(( 0.035, -2.50, 1.18)),
            temp.verts.new(( 0.04, -3.38, 1.12)),
            temp.verts.new((-0.04, -3.38, 1.12)),
        ]
        temp.faces.new((v[0], v[3], v[2], v[1]))
        temp.faces.new((v[4], v[5], v[6], v[7]))
        temp.faces.new((v[0], v[1], v[5], v[4]))
        temp.faces.new((v[1], v[2], v[6], v[5]))
        temp.faces.new((v[2], v[3], v[7], v[6]))
        temp.faces.new((v[3], v[0], v[4], v[7]))
        bmesh.ops.recalc_face_normals(temp, faces=temp.faces)
        bevel_bm(temp, offset=0.014, segments=2)
        rot = Euler((0.0, math.radians(24) * s, 0.0), 'XYZ').to_matrix().to_4x4()
        trans = Matrix.Translation((0.94 * s, 0.0, 0.44))
        bmesh.ops.transform(temp, matrix=trans @ rot, verts=temp.verts)
        vmap = {vv: bm.verts.new(vv.co) for vv in temp.verts}
        for f in temp.faces:
            bm.faces.new([vmap[vv] for vv in f.verts])
        temp.free()

    # Canted wingtip winglets
    for s in (1, -1):
        temp = bmesh.new()
        v = [
            temp.verts.new((-0.045, -1.78, -0.02)),
            temp.verts.new(( 0.045, -1.78, -0.02)),
            temp.verts.new(( 0.045, -2.58, -0.02)),
            temp.verts.new((-0.045, -2.58, -0.02)),
            temp.verts.new((-0.024, -2.26,  0.56)),
            temp.verts.new(( 0.024, -2.26,  0.56)),
            temp.verts.new(( 0.024, -2.74,  0.50)),
            temp.verts.new((-0.024, -2.74,  0.50)),
        ]
        temp.faces.new((v[0], v[3], v[2], v[1]))
        temp.faces.new((v[4], v[5], v[6], v[7]))
        temp.faces.new((v[0], v[1], v[5], v[4]))
        temp.faces.new((v[1], v[2], v[6], v[5]))
        temp.faces.new((v[2], v[3], v[7], v[6]))
        temp.faces.new((v[3], v[0], v[4], v[7]))
        bmesh.ops.recalc_face_normals(temp, faces=temp.faces)
        bevel_bm(temp, offset=0.01, segments=2)
        rot = Euler((0.0, math.radians(-16) * s, 0.0), 'XYZ').to_matrix().to_4x4()
        trans = Matrix.Translation((3.30 * s, 0.0, -0.10))
        bmesh.ops.transform(temp, matrix=trans @ rot, verts=temp.verts)
        vmap = {vv: bm.verts.new(vv.co) for vv in temp.verts}
        for f in temp.faces:
            bm.faces.new([vmap[vv] for vv in f.verts])
        temp.free()

    objs.append(new_mesh_obj("Ship_Hull_Ceramic", bm, mats["ceramic"], col, smooth=False, box_uv_scale=0.34))

    # 2. COCKPIT CANOPY GLASS (Mat_CanopyGlass) — gold/dark-blue tinted faceted Ranger canopy
    bm_glass = bmesh.new()
    canopy_secs = [
        [Vector((-0.44, 0.86, 0.62)), Vector((0.44, 0.86, 0.62)),
         Vector((0.35, 0.86, 0.90)), Vector((-0.35, 0.86, 0.90))],
        [Vector((-0.46, 1.48, 0.44)), Vector((0.46, 1.48, 0.44)),
         Vector((0.34, 1.48, 0.76)), Vector((-0.34, 1.48, 0.76))],
        [Vector((-0.40, 2.08, 0.28)), Vector((0.40, 2.08, 0.28)),
         Vector((0.26, 2.08, 0.54)), Vector((-0.26, 2.08, 0.54))],
        [Vector((-0.28, 2.52, 0.16)), Vector((0.28, 2.52, 0.16)),
         Vector((0.16, 2.52, 0.34)), Vector((-0.16, 2.52, 0.34))],
    ]
    add_beveled_loft(bm_glass, canopy_secs)
    bevel_bm(bm_glass, offset=0.022, segments=3)
    objs.append(new_mesh_obj("Ship_Canopy_Glass", bm_glass, mats["canopy"], col, smooth=True, box_uv_scale=0.6))

    # 3. DARK TITANIUM STRUCTURE, RADIATOR FINS, MULLIONS, RCS PODS, ENGINE SHROUDS
    bm_ti = bmesh.new()

    def add_strut(bm_t, p0, p1, width, height, bevel=0.008, segs=2):
        v0, v1 = Vector(p0), Vector(p1)
        d = v1 - v0
        length = d.length
        mid = 0.5 * (v0 + v1)
        quat = d.normalized().to_track_quat('Y', 'Z')
        mat4 = Matrix.Translation(mid) @ quat.to_matrix().to_4x4()
        temp = bmesh.new()
        bmesh.ops.create_cube(temp, size=1.0)
        bmesh.ops.scale(temp, vec=(width, length, height), verts=temp.verts)
        if bevel > 0:
            bevel_bm(temp, offset=min(bevel, min(width, height) * 0.25), segments=segs)
        bmesh.ops.transform(temp, matrix=mat4, verts=temp.verts)
        vmap = {vv: bm_t.verts.new(vv.co) for vv in temp.verts}
        for f in temp.faces:
            bm_t.faces.new([vmap[vv] for vv in f.verts])
        temp.free()

    # Exact canopy frame mullions built from endpoint-to-endpoint struts (flush on glass!)
    add_strut(bm_ti, (0.0, 0.84, 0.915), (0.0, 2.54, 0.34), 0.055, 0.065, bevel=0.008, segs=2)
    for s in (1, -1):
        add_strut(bm_ti, (0.355 * s, 0.84, 0.90), (0.165 * s, 2.54, 0.34), 0.052, 0.062, bevel=0.008, segs=2)
        add_strut(bm_ti, (0.44 * s, 0.85, 0.62), (0.285 * s, 2.53, 0.165), 0.055, 0.075, bevel=0.008, segs=2)
    # Cross ribs
    add_strut(bm_ti, (-0.36, 1.18, 0.835), (0.36, 1.18, 0.835), 0.052, 0.055, bevel=0.006, segs=1)
    add_strut(bm_ti, (-0.34, 1.56, 0.72), (0.34, 1.56, 0.72), 0.050, 0.052, bevel=0.006, segs=1)
    add_strut(bm_ti, (-0.27, 2.08, 0.545), (0.27, 2.08, 0.545), 0.048, 0.050, bevel=0.006, segs=1)
    add_strut(bm_ti, (-0.17, 2.52, 0.345), (0.17, 2.52, 0.345), 0.046, 0.050, bevel=0.006, segs=1)

    # Rear engine bulkhead plate & structural cross-ribs
    make_mirror_box(bm_ti, (0.0, -3.28, 0.14), (2.40, 0.18, 0.72), mirror_x=False, bevel=0.024, segs=2)
    for k in range(5):
        zz = -0.10 + k * 0.12
        make_mirror_box(bm_ti, (0.0, -3.37, zz), (2.22, 0.06, 0.04), mirror_x=False, bevel=0.006, segs=1)

    # Twin intake flank housings along fuselage sides with internal intake splitter vanes
    make_mirror_box(bm_ti, (1.16, -0.35, 0.12), (0.48, 2.55, 0.42), rot_euler=(0.0, 0.08, -0.06), bevel=0.028, segs=3)
    make_mirror_box(bm_ti, (1.28, 0.90, 0.08), (0.34, 0.18, 0.28), rot_euler=(0.0, 0.08, -0.10), bevel=0.012, segs=2)
    for vane_z in (0.02, 0.09, 0.16):
        make_mirror_box(bm_ti, (1.28, 0.96, vane_z), (0.30, 0.20, 0.025), rot_euler=(0.0, 0.08, -0.10), bevel=0.004, segs=1)

    # Segmented flank radiator cooling fins (clearly visible from 3/4, top, side!)
    for i in range(8):
        yy = -0.45 - i * 0.28
        make_mirror_box(bm_ti, (1.42, yy, 0.18), (0.16, 0.16, 0.042), rot_euler=(0.0, 0.35, 0.0), bevel=0.007, segs=2)
        make_mirror_box(bm_ti, (1.42, yy, 0.08), (0.16, 0.16, 0.042), rot_euler=(0.0, 0.35, 0.0), bevel=0.007, segs=2)

    # Dorsal twin radiator fin louvers & heat exchanger ribs between stabilizers
    for i in range(7):
        yy = -1.45 - i * 0.23
        make_mirror_box(bm_ti, (0.0, yy, 0.92), (0.72, 0.11, 0.045), mirror_x=False, rot_euler=(0.35, 0.0, 0.0), bevel=0.006, segs=2)
    # Recessed dorsal equipment manifold greebles
    for gx in (-0.18, 0.18):
        make_mirror_box(bm_ti, (gx, -1.05, 1.03), (0.14, 0.56, 0.055), mirror_x=False, bevel=0.008, segs=2)
    make_mirror_cylinder(bm_ti, (0.0, -2.02, 1.00), 0.18, 0.16, 0.07, segs=24, mirror_x=False)
    make_mirror_cylinder(bm_ti, (0.0, -2.02, 1.04), 0.11, 0.10, 0.05, segs=20, mirror_x=False)

    # Aft trailing flap / elevon titanium hinges & fairings
    make_mirror_box(bm_ti, (1.92, -2.84, -0.10), (1.16, 0.34, 0.10), rot_euler=(0.04, 0.0, -0.16), bevel=0.016, segs=2)
    for hx in (1.55, 2.05, 2.52):
        make_mirror_box(bm_ti, (hx, -2.68, -0.02), (0.09, 0.42, 0.13), rot_euler=(0.0, 0.0, -0.14), bevel=0.01, segs=2)

    # Twin vectored circular ion engine nacelles (HOLLOW outer shrouds + gimbal collars + cooling ribs!)
    for sx in (0.64, -0.64):
        # Hollow cylindrical barrel (open rear, capped front bulkhead)
        temp_shroud = bmesh.new()
        bmesh.ops.create_cone(temp_shroud, cap_ends=False, segments=40, radius1=0.56, radius2=0.52, depth=0.92)
        bmesh.ops.solidify(temp_shroud, geom=temp_shroud.faces[:], thickness=0.065)
        rot = Euler((math.pi * 0.5, 0.0, 0.0), 'XYZ').to_matrix().to_4x4()
        bmesh.ops.transform(temp_shroud, matrix=Matrix.Translation((sx, -3.55, 0.10)) @ rot, verts=temp_shroud.verts)
        vmap = {vv: bm_ti.verts.new(vv.co) for vv in temp_shroud.verts}
        for f in temp_shroud.faces:
            bm_ti.faces.new([vmap[vv] for vv in f.verts])
        temp_shroud.free()

        # Stepped gimbal collar ring
        temp_col = bmesh.new()
        bmesh.ops.create_cone(temp_col, cap_ends=False, segments=40, radius1=0.63, radius2=0.61, depth=0.28)
        bmesh.ops.solidify(temp_col, geom=temp_col.faces[:], thickness=0.06)
        bmesh.ops.transform(temp_col, matrix=Matrix.Translation((sx, -3.28, 0.10)) @ rot, verts=temp_col.verts)
        vmap = {vv: bm_ti.verts.new(vv.co) for vv in temp_col.verts}
        for f in temp_col.faces:
            bm_ti.faces.new([vmap[vv] for vv in f.verts])
        temp_col.free()

        # Cooling ring fins wrapping outer shroud
        for ry in (-3.45, -3.65, -3.85):
            temp_r = bmesh.new()
            bmesh.ops.create_cone(temp_r, cap_ends=False, segments=36, radius1=0.59, radius2=0.59, depth=0.055)
            bmesh.ops.solidify(temp_r, geom=temp_r.faces[:], thickness=0.04)
            bmesh.ops.transform(temp_r, matrix=Matrix.Translation((sx, ry, 0.10)) @ rot, verts=temp_r.verts)
            vmap = {vv: bm_ti.verts.new(vv.co) for vv in temp_r.verts}
            for f in temp_r.faces:
                bm_ti.faces.new([vmap[vv] for vv in f.verts])
            temp_r.free()

        # 8 axial actuator struts around each nozzle shroud
        for k in range(8):
            ang = k * (2.0 * math.pi / 8.0) + math.pi / 8.0
            px = sx + math.cos(ang) * 0.56
            pz = 0.10 + math.sin(ang) * 0.56
            make_mirror_box(bm_ti, (px, -3.66, pz), (0.065, 0.72, 0.075),
                            rot_euler=(0.0, -ang, 0.0), mirror_x=False, bevel=0.008, segs=2)

        # Recessed inner backing bulkhead inside barrel so camera never sees void through ship
        make_mirror_cylinder(bm_ti, (sx, -3.45, 0.10), 0.48, 0.48, 0.08, segs=32,
                             rot_euler=(math.pi * 0.5, 0.0, 0.0), mirror_x=False, cap=True)

    # Center ventral auxiliary stabilizer / cooling spine
    make_mirror_box(bm_ti, (0.0, -2.40, -0.44), (0.28, 1.55, 0.16), mirror_x=False, bevel=0.02, segs=2)

    # Micro RCS attitude thruster pods (forward chines + aft wing roots)
    make_mirror_box(bm_ti, (0.86, 2.38, -0.02), (0.24, 0.38, 0.18), bevel=0.02, segs=2)
    make_mirror_cylinder(bm_ti, (0.98, 2.40, -0.02), 0.048, 0.028, 0.12, segs=16,
                         rot_euler=(0.0, math.pi * 0.5, 0.0), mirror_x=True)
    make_mirror_cylinder(bm_ti, (0.86, 2.40, 0.08), 0.042, 0.026, 0.10, segs=16,
                         rot_euler=(0.0, 0.0, 0.0), mirror_x=True)
    make_mirror_box(bm_ti, (2.60, -2.35, -0.10), (0.26, 0.42, 0.18), bevel=0.02, segs=2)
    make_mirror_cylinder(bm_ti, (2.60, -2.35, -0.20), 0.048, 0.028, 0.12, segs=16,
                         rot_euler=(math.pi, 0.0, 0.0), mirror_x=True)

    # Seated dorsal sensor blade antenna with collar base (NO floating gap!)
    make_mirror_box(bm_ti, (0.0, -0.22, 0.94), (0.12, 0.46, 0.14), mirror_x=False, bevel=0.012, segs=2)
    add_strut(bm_ti, (0.0, -0.14, 0.96), (0.0, -0.34, 1.32), 0.028, 0.24, bevel=0.004, segs=1)
    # Forward pitot/lidar boom firmly seated in nose collar
    make_mirror_cylinder(bm_ti, (0.0, 4.10, -0.04), 0.036, 0.012, 0.62, segs=16,
                         rot_euler=(math.pi * 0.5, 0.0, 0.0), mirror_x=False)
    make_mirror_box(bm_ti, (0.52, 3.00, 0.10), (0.04, 0.22, 0.12), rot_euler=(0.0, 0.0, -0.2), bevel=0.006, segs=2)

    # Landing skid seam fairings (flush under belly)
    make_mirror_box(bm_ti, (0.64, 0.35, -0.41), (0.28, 1.50, 0.07), bevel=0.016, segs=2)

    objs.append(new_mesh_obj("Ship_Frame_Titanium", bm_ti, mats["titanium"], col, smooth=False, box_uv_scale=0.55))

    # 4. VENTRAL HEAT SHIELD (Mat_HeatShield) — Space Shuttle inspired carbon thermal belly
    bm_hs = bmesh.new()
    belly_secs = [
        [Vector((-0.98, -3.10, -0.35)), Vector((0.98, -3.10, -0.35)),
         Vector((1.06, -3.10, -0.44)), Vector((-1.06, -3.10, -0.44))],
        [Vector((-1.06, -0.80, -0.41)), Vector((1.06, -0.80, -0.41)),
         Vector((1.08, -0.80, -0.48)), Vector((-1.08, -0.80, -0.48))],
        [Vector((-0.92,  1.20, -0.38)), Vector((0.92,  1.20, -0.38)),
         Vector((0.88,  1.20, -0.45)), Vector((-0.88,  1.20, -0.45))],
        [Vector((-0.60,  2.75, -0.27)), Vector((0.60,  2.75, -0.27)),
         Vector((0.52,  2.75, -0.34)), Vector((-0.52,  2.75, -0.34))],
        [Vector((-0.24,  3.75, -0.18)), Vector((0.24,  3.75, -0.18)),
         Vector((0.18,  3.75, -0.23)), Vector((-0.18,  3.75, -0.23))],
    ]
    add_beveled_loft(bm_hs, belly_secs)
    bevel_bm(bm_hs, offset=0.015, segments=1)

    # Dark thermal leading-edge strips on swept wings
    le_prof = [
        (1.26,  1.28, -0.08, 0.25),
        (3.30, -1.88, -0.14, 0.14),
        (3.16, -2.02, -0.14, 0.15),
        (1.22,  0.96, -0.08, 0.26),
    ]
    add_prism_strip(bm_hs, le_prof, 0.0, bevel=0.016, mirror_x=True, z_offset=0.02, segs=2)
    objs.append(new_mesh_obj("Ship_HeatShield", bm_hs, mats["heatshield"], col, smooth=False, box_uv_scale=0.45))

    # 5. BURNT-ORANGE INDUSTRIAL HAZARD STRIPES (clean flush inlaid accents — ZERO bowties or floating blocks!)
    bm_or = bmesh.new()
    # Clean convex quad along outer upper wing surface
    stripe_prof = [
        (2.38, -1.25, -0.03, 0.045),
        (2.74, -1.65, -0.05, 0.045),
        (2.60, -2.18, -0.06, 0.045),
        (2.14, -2.12, -0.04, 0.045),
    ]
    add_prism_strip(bm_or, stripe_prof, 0.0, bevel=0.006, mirror_x=True, z_offset=0.088, segs=1)
    # Flush tail stabilizer warning band aligned directly inside the canted fin!
    for s in (1, -1):
        temp = bmesh.new()
        v = [
            temp.verts.new((-0.052, -2.30, 0.86)),
            temp.verts.new(( 0.052, -2.30, 0.86)),
            temp.verts.new(( 0.052, -3.22, 0.82)),
            temp.verts.new((-0.052, -3.22, 0.82)),
            temp.verts.new((-0.044, -2.44, 1.04)),
            temp.verts.new(( 0.044, -2.44, 1.04)),
            temp.verts.new(( 0.044, -3.32, 1.00)),
            temp.verts.new((-0.044, -3.32, 1.00)),
        ]
        temp.faces.new((v[0], v[3], v[2], v[1]))
        temp.faces.new((v[4], v[5], v[6], v[7]))
        temp.faces.new((v[0], v[1], v[5], v[4]))
        temp.faces.new((v[1], v[2], v[6], v[5]))
        temp.faces.new((v[2], v[3], v[7], v[6]))
        temp.faces.new((v[3], v[0], v[4], v[7]))
        bmesh.ops.recalc_face_normals(temp, faces=temp.faces)
        bevel_bm(temp, offset=0.005, segments=1)
        rot = Euler((0.0, math.radians(24) * s, 0.0), 'XYZ').to_matrix().to_4x4()
        trans = Matrix.Translation((0.94 * s, 0.0, 0.44))
        bmesh.ops.transform(temp, matrix=trans @ rot, verts=temp.verts)
        vmap = {vv: bm_or.verts.new(vv.co) for vv in temp.verts}
        for f in temp.faces:
            bm_or.faces.new([vmap[vv] for vv in f.verts])
        temp.free()
    # Nose warning band behind sensor cap (flush)
    make_mirror_box(bm_or, (0.0, 3.24, 0.14), (0.42, 0.16, 0.06), mirror_x=False, rot_euler=(-0.22, 0.0, 0.0), bevel=0.006, segs=1)
    objs.append(new_mesh_obj("Ship_HazardStripes", bm_or, mats["orange"], col, smooth=False, box_uv_scale=1.0))

    # 6. INNER VECTORED NOZZLE BELLS (open hollow alloy cones so inner ion glow shines clearly!)
    bm_noz = bmesh.new()
    for sx in (0.64, -0.64):
        temp = bmesh.new()
        bmesh.ops.create_cone(temp, cap_ends=False, segments=40, radius1=0.39, radius2=0.49, depth=0.60)
        bmesh.ops.solidify(temp, geom=temp.faces[:], thickness=0.048)
        rot = Euler((math.pi * 0.5, 0.0, 0.0), 'XYZ').to_matrix().to_4x4()
        bmesh.ops.transform(temp, matrix=Matrix.Translation((sx, -3.96, 0.10)) @ rot, verts=temp.verts)
        vmap = {vv: bm_noz.verts.new(vv.co) for vv in temp.verts}
        for f in temp.faces:
            bm_noz.faces.new([vmap[vv] for vv in f.verts])
        temp.free()
        # Small concentric turbine core spike recessed inside the hollow nozzle!
        make_mirror_cylinder(bm_noz, (sx, -3.82, 0.10), 0.16, 0.07, 0.42, segs=24,
                             rot_euler=(-math.pi * 0.5, 0.0, 0.0), mirror_x=False, cap=True)
        # 6 radial exhaust stator vanes spanning between core spike and nozzle rim
        for k in range(6):
            ang = k * (2.0 * math.pi / 6.0)
            px = sx + math.cos(ang) * 0.27
            pz = 0.10 + math.sin(ang) * 0.27
            make_mirror_box(bm_noz, (px, -3.76, pz), (0.24, 0.12, 0.03),
                            rot_euler=(0.0, -ang, 0.0), mirror_x=False, bevel=0.004, segs=1)
    objs.append(new_mesh_obj("Ship_NozzleBells", bm_noz, mats["nozzle_hot"], col, smooth=True, box_uv_scale=0.8))

    # 7. EMISSIVE PARTS (ONLY bright recessed inner ion engine ring + flush wingtip nav lights!)
    bm_ion = bmesh.new()
    for sx in (0.64, -0.64):
        # Prominent concentric glowing cyan plasma ring visible deep inside each open nozzle bell
        temp_ring = bmesh.new()
        bmesh.ops.create_cone(temp_ring, cap_ends=False, segments=36, radius1=0.35, radius2=0.37, depth=0.22)
        bmesh.ops.solidify(temp_ring, geom=temp_ring.faces[:], thickness=0.055)
        rot = Euler((math.pi * 0.5, 0.0, 0.0), 'XYZ').to_matrix().to_4x4()
        bmesh.ops.transform(temp_ring, matrix=Matrix.Translation((sx, -3.72, 0.10)) @ rot, verts=temp_ring.verts)
        vmap = {vv: bm_ion.verts.new(vv.co) for vv in temp_ring.verts}
        for f in temp_ring.faces:
            bm_ion.faces.new([vmap[vv] for vv in f.verts])
        temp_ring.free()
        # Inner annular diffuser plasma disc facing strictly aft (-Y)
        make_mirror_cylinder(bm_ion, (sx, -3.68, 0.10), 0.34, 0.34, 0.06, segs=32,
                             rot_euler=(math.pi * 0.5, 0.0, 0.0), mirror_x=False, cap=True)
    objs.append(new_mesh_obj("Ship_Emissive_IonCore", bm_ion, mats["emissive_ion"], col, smooth=True, box_uv_scale=1.0))

    # Flush wingtip navigation strobes seated EXACTLY on the canted winglet top tips!
    # Winglet base at x=3.30, height=0.52, cant=-16 deg -> top is at x = 3.30 - sin(16°)*0.52 ≈ 3.16
    tip_x = 3.30 - math.sin(math.radians(16)) * 0.50
    bm_np = bmesh.new()
    make_mirror_box(bm_np, (-tip_x, -2.50, 0.42), (0.072, 0.24, 0.065), mirror_x=False,
                    rot_euler=(0.0, math.radians(16), 0.0), bevel=0.012, segs=2)
    objs.append(new_mesh_obj("Ship_Emissive_NavPort", bm_np, mats["emissive_nav_port"], col, smooth=True))

    bm_ns = bmesh.new()
    make_mirror_box(bm_ns, (tip_x, -2.50, 0.42), (0.072, 0.24, 0.065), mirror_x=False,
                    rot_euler=(0.0, math.radians(-16), 0.0), bevel=0.012, segs=2)
    objs.append(new_mesh_obj("Ship_Emissive_NavStbd", bm_ns, mats["emissive_nav_stbd"], col, smooth=True))

    return objs


def build_ring_module(mats, col):
    """
    Dyson Ring modular wreckage arc segment.
    Centered at origin (radius curve centered in XZ plane, width along Y), ~15m chord length.
    Triangle budget <= 12,000 tris.
    """
    objs = []
    R = 26.0
    arc_half = math.radians(17.0)  # 34 deg curved megastructure arc

    def arc_mat(angle, radial_offset=0.0, y_offset=0.0, roll=0.0, pitch=0.0, yaw=0.0):
        # Curve sits centered at Z=-R so at angle=0 point is at (0, 0, 0)
        x = (R + radial_offset) * math.sin(angle)
        z = (R + radial_offset) * math.cos(angle) - R
        base = Euler((0.0, angle, 0.0), 'XYZ').to_matrix().to_4x4()
        extra = Euler((pitch, yaw, roll), 'XYZ').to_matrix().to_4x4()
        return Matrix.Translation((x, y_offset, z)) @ base @ extra

    def add_box_at(bm, mat4, size, bevel=0.03, segs=1):
        temp = bmesh.new()
        bmesh.ops.create_cube(temp, size=1.0)
        bmesh.ops.scale(temp, vec=size, verts=temp.verts)
        if bevel > 0:
            bevel_bm(temp, offset=min(bevel, min(size) * 0.22), segments=segs)
        bmesh.ops.transform(temp, matrix=mat4, verts=temp.verts)
        vmap = {v: bm.verts.new(v.co) for v in temp.verts}
        for f in temp.faces:
            bm.faces.new([vmap[v] for v in f.verts])
        temp.free()

    def add_cyl_at(bm, mat4, r1, r2, depth, segs=16):
        temp = bmesh.new()
        bmesh.ops.create_cone(temp, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=depth)
        bmesh.ops.transform(temp, matrix=mat4, verts=temp.verts)
        vmap = {v: bm.verts.new(v.co) for v in temp.verts}
        for f in temp.faces:
            bm.faces.new([vmap[v] for v in f.verts])
        temp.free()

    bm_truss = bmesh.new()
    bm_armor = bmesh.new()
    bm_solar = bmesh.new()
    bm_orange = bmesh.new()
    bm_blue_em = bmesh.new()
    bm_amb_em = bmesh.new()

    n_bays = 10
    angles = [-arc_half + (2.0 * arc_half) * (i / n_bays) for i in range(n_bays + 1)]
    bay_len = (2.0 * arc_half * R) / n_bays

    # 1. HEAVY TRUSS CHORD BEAMS (4 longitudinal main chords along arc)
    chord_offsets = [(-1.35, -2.4), (-1.35, 2.4), (1.35, -2.4), (1.35, 2.4)]
    for i in range(n_bays):
        a0, a1 = angles[i], angles[i + 1]
        am = 0.5 * (a0 + a1)
        for ro, yo in chord_offsets:
            # Slightly leave one broken bay missing an outer beam for dramatic wreckage silhouette!
            if i == 5 and ro > 0 and yo > 0:
                continue
            add_box_at(bm_truss, arc_mat(am, ro, yo), (bay_len * 1.06, 0.42, 0.42), bevel=0.025, segs=1)

        # Diagonal cross bracing on front/back faces and top/bottom
        if i != 5:
            add_box_at(bm_truss, arc_mat(am, 0.0, -2.4, pitch=0.0, yaw=0.0, roll=0.0) @ Euler((0, math.radians(48 if i % 2 == 0 else -48), 0)).to_matrix().to_4x4(),
                       (bay_len * 1.38, 0.18, 0.18), bevel=0.015, segs=1)
            add_box_at(bm_truss, arc_mat(am, 0.0, 2.4) @ Euler((0, math.radians(-48 if i % 2 == 0 else 48), 0)).to_matrix().to_4x4(),
                       (bay_len * 1.38, 0.18, 0.18), bevel=0.015, segs=1)
        # Inner floor structural cross-struts
        add_box_at(bm_truss, arc_mat(am, -1.35, 0.0) @ Euler((0, 0, math.radians(38 if i % 2 == 0 else -38))).to_matrix().to_4x4(),
                   (bay_len * 1.25, 0.22, 0.18), bevel=0.015, segs=1)

    # Heavy bulkhead frame ribs at every bay station
    for i, a in enumerate(angles):
        add_box_at(bm_truss, arc_mat(a, 0.0, -2.4), (0.34, 0.46, 3.05), bevel=0.025, segs=1)
        add_box_at(bm_truss, arc_mat(a, 0.0, 2.4), (0.34, 0.46, 3.05), bevel=0.025, segs=1)
        add_box_at(bm_truss, arc_mat(a, -1.35, 0.0), (0.34, 5.10, 0.44), bevel=0.025, segs=1)
        if i not in (4, 5):
            add_box_at(bm_truss, arc_mat(a, 1.35, 0.0), (0.30, 5.10, 0.36), bevel=0.025, segs=1)

    # Exposed reactor cooling pipes running through the breach along arc tangent X!
    bm_pipes = bmesh.new()
    for py, pz, r in [(-1.05, -0.25, 0.17), (-0.45, -0.55, 0.14), (0.40, -0.20, 0.19), (1.05, -0.48, 0.15)]:
        for i in range(1, n_bays - 1):
            am = 0.5 * (angles[i] + angles[i + 1])
            m = arc_mat(am, pz, py) @ Euler((0.0, math.pi * 0.5, 0.0)).to_matrix().to_4x4()
            add_cyl_at(bm_pipes, m, r, r, bay_len * 1.08, segs=8)
            if i % 2 == 0:
                add_cyl_at(bm_pipes, m, r * 1.38, r * 1.38, 0.22, segs=8)
    # Merge pipes into truss mesh
    vmap = {v: bm_truss.verts.new(v.co) for v in bm_pipes.verts}
    for f in bm_pipes.faces:
        bm_truss.faces.new([vmap[v] for v in f.verts])
    bm_pipes.free()

    # 2. LAYERED ARMOR BLAST BAFFLES (outer/inner stepped plates, some fractured/tilted!)
    for i in range(n_bays):
        am = 0.5 * (angles[i] + angles[i + 1])
        # Outer armor deck — leave bays 4 & 5 partially torn open for wreckage story!
        if i not in (4, 5):
            add_box_at(bm_armor, arc_mat(am, 1.72, -1.25), (bay_len * 0.90, 2.20, 0.34), bevel=0.04, segs=2)
            add_box_at(bm_armor, arc_mat(am, 1.72, 1.25), (bay_len * 0.90, 2.20, 0.34), bevel=0.04, segs=2)
            # Layered stepped top cap
            if i % 2 == 0:
                add_box_at(bm_armor, arc_mat(am, 2.02, 0.0), (bay_len * 0.72, 3.10, 0.24), bevel=0.035, segs=2)
        elif i == 4:
            # Tilted torn blast baffle hanging off hinge
            add_box_at(bm_armor, arc_mat(am, 1.98, -1.20, pitch=0.22, yaw=0.14, roll=-0.34),
                       (bay_len * 0.86, 2.05, 0.30), bevel=0.035, segs=1)
        elif i == 5:
            # Bent twisted side plate
            add_box_at(bm_armor, arc_mat(am, 1.60, 1.40, pitch=-0.28, yaw=-0.18, roll=0.40),
                       (bay_len * 0.78, 1.75, 0.26), bevel=0.03, segs=1)

        # Inner radiation baffles
        add_box_at(bm_armor, arc_mat(am, -1.68, -1.35), (bay_len * 0.92, 1.95, 0.28), bevel=0.03, segs=1)
        add_box_at(bm_armor, arc_mat(am, -1.68, 1.35), (bay_len * 0.92, 1.95, 0.28), bevel=0.03, segs=1)

        # Side skirt armored cowls
        if i != 5:
            add_box_at(bm_armor, arc_mat(am, 0.0, -2.86), (bay_len * 0.84, 0.26, 2.05), bevel=0.03, segs=1)
            add_box_at(bm_armor, arc_mat(am, 0.0, 2.86), (bay_len * 0.84, 0.26, 2.05), bevel=0.03, segs=1)

    # Torn orange hazard collar stripes flanking the breach & module ends
    for idx in (0, 3, 6, 9):
        am = 0.5 * (angles[idx] + angles[idx + 1])
        add_box_at(bm_orange, arc_mat(am, 1.56, -2.72), (bay_len * 0.78, 0.34, 0.48), bevel=0.015, segs=1)
        add_box_at(bm_orange, arc_mat(am, 1.56, 2.72), (bay_len * 0.78, 0.34, 0.48), bevel=0.015, segs=1)

    # 3. SOLAR / RADIATOR BOOM WINGS extending out from sides
    for bay_idx, side in [(1, -1), (2, 1), (7, -1), (8, 1)]:
        am = 0.5 * (angles[bay_idx] + angles[bay_idx + 1])
        add_box_at(bm_truss, arc_mat(am, 0.25, side * 4.45), (0.34, 3.20, 0.26), bevel=0.02, segs=1)
        add_box_at(bm_solar, arc_mat(am, 0.25, side * 4.65), (1.35, 2.85, 0.09), bevel=0.015, segs=1)
        add_box_at(bm_truss, arc_mat(am, 0.25, side * 4.65), (1.42, 0.14, 0.14), bevel=0.01, segs=1)

    # 4. SUBTLE EMISSIVE INDICATOR LIGHT STRIPS (cold-blue docking guide + recessed warm-amber hazard beacons)
    for i in range(n_bays):
        am = 0.5 * (angles[i] + angles[i + 1])
        if i % 2 == 0:
            add_box_at(bm_blue_em, arc_mat(am, 1.48, -2.42), (bay_len * 0.44, 0.12, 0.09), bevel=0.008, segs=1)
            add_box_at(bm_blue_em, arc_mat(am, 1.48, 2.42), (bay_len * 0.44, 0.12, 0.09), bevel=0.008, segs=1)
            add_box_at(bm_blue_em, arc_mat(am, -1.62, -2.42), (bay_len * 0.44, 0.12, 0.09), bevel=0.008, segs=1)
            add_box_at(bm_blue_em, arc_mat(am, -1.62, 2.42), (bay_len * 0.44, 0.12, 0.09), bevel=0.008, segs=1)
        elif i not in (4, 5):
            add_box_at(bm_amb_em, arc_mat(am, 1.80, -2.48), (bay_len * 0.24, 0.12, 0.09), bevel=0.008, segs=1)
            add_box_at(bm_amb_em, arc_mat(am, 1.80, 2.48), (bay_len * 0.24, 0.12, 0.09), bevel=0.008, segs=1)

    # Breach warning beacons seated flush onto intact bulkhead frame edges
    for a in (angles[4], angles[6]):
        add_box_at(bm_amb_em, arc_mat(a, 1.42, 0.0), (0.20, 0.48, 0.16), bevel=0.01, segs=1)

    objs.append(new_mesh_obj("Ring_Truss", bm_truss, mats["titanium"], col, smooth=False, box_uv_scale=0.35))
    objs.append(new_mesh_obj("Ring_Armor", bm_armor, mats["ring_armor"], col, smooth=False, box_uv_scale=0.25))
    objs.append(new_mesh_obj("Ring_Solar", bm_solar, mats["solar"], col, smooth=False, box_uv_scale=0.4))
    objs.append(new_mesh_obj("Ring_Hazard", bm_orange, mats["orange"], col, smooth=False, box_uv_scale=0.6))
    objs.append(new_mesh_obj("Ring_Emissive_Blue", bm_blue_em, mats["emissive_ion"], col, smooth=False))
    objs.append(new_mesh_obj("Ring_Emissive_Amber", bm_amb_em, mats["emissive_amber"], col, smooth=False))
    return objs


def count_tris(objs):
    total = 0
    for o in objs:
        if o.type == 'MESH':
            o.data.calc_loop_triangles()
            total += len(o.data.loop_triangles)
    return total


def center_and_apply(objs):
    # Compute combined world-space bounding box
    bpy.context.view_layer.update()
    mn = Vector((1e9, 1e9, 1e9))
    mx = Vector((-1e9, -1e9, -1e9))
    for o in objs:
        for corner in o.bound_box:
            wc = o.matrix_world @ Vector(corner)
            mn.x = min(mn.x, wc.x); mn.y = min(mn.y, wc.y); mn.z = min(mn.z, wc.z)
            mx.x = max(mx.x, wc.x); mx.y = max(mx.y, wc.y); mx.z = max(mx.z, wc.z)
    center = 0.5 * (mn + mx)
    for o in objs:
        o.location -= center
    bpy.context.view_layer.update()
    # Apply transforms cleanly
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.ops.object.select_all(action='DESELECT')
    return mx - mn


def setup_studio_lighting(scene, target_dist=8.0):
    scene.render.engine = 'BLENDER_EEVEE'
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    if hasattr(scene, "eevee"):
        if hasattr(scene.eevee, "taa_render_samples"):
            scene.eevee.taa_render_samples = 32
        if hasattr(scene.eevee, "use_bloom"):
            scene.eevee.use_bloom = True

    scene.view_settings.view_transform = 'AgX'
    try:
        scene.view_settings.look = 'AgX - Medium High Contrast'
    except Exception:
        pass
    scene.view_settings.exposure = 0.15

    # Deep cold space world background
    world = bpy.data.worlds.new("SpaceWorld")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    bg = nt.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.04, 0.07, 0.12, 1.0)
        bg.inputs["Strength"].default_value = 1.15

    def add_light(name, ltype, energy, color, loc, target=(0, 0, 0), size=4.0):
        ldata = bpy.data.lights.new(name, type=ltype)
        ldata.energy = energy
        ldata.color = color
        if ltype == 'AREA':
            ldata.size = size
        elif ltype == 'SUN':
            ldata.angle = math.radians(1.2)
        lobj = bpy.data.objects.new(name, ldata)
        lobj.location = loc
        direction = Vector(target) - Vector(loc)
        lobj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
        scene.collection.objects.link(lobj)
        return lobj

    # Mandatory Warm Gold Key Backlight + Cool Steel-Blue Rim/Fill Light
    add_light("Key_WarmGold_Back", 'SUN', 4.4, (1.0, 0.80, 0.54), (-target_dist * 0.9, -target_dist * 0.9, target_dist * 0.65))
    add_light("Fill_CoolBlue_Front", 'AREA', 420.0 * (target_dist / 8.0) ** 2, (0.56, 0.74, 1.0),
              (target_dist * 1.1, target_dist * 1.0, target_dist * 0.60), size=target_dist * 1.0)
    add_light("Rim_CrispSteel", 'AREA', 280.0 * (target_dist / 8.0) ** 2, (0.68, 0.84, 1.0),
              (target_dist * 0.3, -target_dist * 1.2, -target_dist * 0.30), size=target_dist * 0.8)
    add_light("Bounce_AmberUnder", 'AREA', 120.0 * (target_dist / 8.0) ** 2, (0.95, 0.72, 0.48),
              (-target_dist * 0.8, target_dist * 0.5, -target_dist * 0.8), size=target_dist * 1.1)


def render_4_views(scene, prefix, cam_views):
    os.makedirs(RENDER_DIR, exist_ok=True)
    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.clip_start = 0.05
    cam_data.clip_end = 500.0
    cam_obj = bpy.data.objects.new("PreviewCam", cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    for suffix, loc, target, lens in cam_views:
        cam_data.lens = lens
        cam_obj.location = loc
        direction = Vector(target) - Vector(loc)
        cam_obj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
        out_path = os.path.join(RENDER_DIR, f"{prefix}_{suffix}.png")
        scene.render.filepath = out_path
        bpy.ops.render.render(write_still=True)
        print(f"[render] Saved {out_path}")


def main():
    argv = sys.argv
    extra = argv[argv.index("--") + 1:] if "--" in argv else []
    do_export = "--export" in extra

    make_textures.generate_all_textures(TEX_DIR)

    # ---- ASSET 1: SHIP ----
    clear_scene()
    scene = bpy.context.scene
    mats = build_materials()
    ship_col = bpy.data.collections.new("ShipCollection")
    scene.collection.children.link(ship_col)
    ship_objs = build_ship(mats, ship_col)
    dims = center_and_apply(ship_objs)
    tris = count_tris(ship_objs)
    print(f"[ship] Dimensions (X,Y,Z): {dims.x:.2f} x {dims.y:.2f} x {dims.z:.2f} | Triangles: {tris}")

    setup_studio_lighting(scene, target_dist=8.0)
    render_4_views(scene, "ship", [
        ("01_front34", (7.4, 6.8, 3.6), (0.0, 0.1, 0.0), 42),
        ("02_rear_engines", (-2.6, -7.8, 1.3), (0.0, -3.2, 0.1), 46),
        ("03_top", (0.0, 0.0, 15.2), (0.0, 0.0, 0.0), 42),
        ("04_side", (13.6, 0.0, 0.9), (0.0, 0.0, 0.0), 46),
    ])

    if do_export:
        os.makedirs(MODEL_DIR, exist_ok=True)
        bpy.ops.object.select_all(action='DESELECT')
        for o in ship_objs:
            o.select_set(True)
        ship_glb = os.path.join(MODEL_DIR, "ship.glb")
        bpy.ops.export_scene.gltf(
            filepath=ship_glb,
            export_format='GLB',
            use_selection=True,
            export_yup=True,
            export_apply=True,
            export_texcoords=True,
            export_normals=True,
            export_materials='EXPORT',
            export_image_format='AUTO',
        )
        print(f"[export] Wrote {ship_glb} ({os.path.getsize(ship_glb):,} bytes)")

    # ---- ASSET 2: RING MODULE ----
    clear_scene()
    scene = bpy.context.scene
    mats = build_materials()
    ring_col = bpy.data.collections.new("RingCollection")
    scene.collection.children.link(ring_col)
    ring_objs = build_ring_module(mats, ring_col)
    rdims = center_and_apply(ring_objs)
    rtris = count_tris(ring_objs)
    print(f"[ring_module] Dimensions (X,Y,Z): {rdims.x:.2f} x {rdims.y:.2f} x {rdims.z:.2f} | Triangles: {rtris}")

    setup_studio_lighting(scene, target_dist=16.0)
    render_4_views(scene, "ring", [
        ("01_front34", (15.0, -14.5, 9.0), (0.0, 0.0, 0.0), 38),
        ("02_rear_detail", (-10.0, 12.0, 6.0), (0.0, 0.0, 0.0), 42),
        ("03_top", (0.0, 0.1, 26.0), (0.0, 0.0, 0.0), 40),
        ("04_side", (22.0, -2.5, 1.5), (0.0, 0.0, 0.0), 42),
    ])

    if do_export:
        bpy.ops.object.select_all(action='DESELECT')
        for o in ring_objs:
            o.select_set(True)
        ring_glb = os.path.join(MODEL_DIR, "ring_module.glb")
        bpy.ops.export_scene.gltf(
            filepath=ring_glb,
            export_format='GLB',
            use_selection=True,
            export_yup=True,
            export_apply=True,
            export_texcoords=True,
            export_normals=True,
            export_materials='EXPORT',
            export_image_format='AUTO',
        )
        print(f"[export] Wrote {ring_glb} ({os.path.getsize(ring_glb):,} bytes)")


if __name__ == "__main__":
    main()
