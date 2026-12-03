# Astra prompts: Sliding Doors 3D assets

How to use this file:

1. Start every Astra session by pasting **Block 0 (style and rules)**. It applies to every asset.
2. Then paste **one asset block at a time** (A1, A2, …). Check the preview renders before moving on.
3. Export as described in each batch (one `.glb` per batch) into `web/public/models/`.

Batches, in priority order: **A tracks → B trains → C tickets and stamps → D stations → E nature → F story props**. The scroll animation needs A and B first.

Exact names, dimensions and origins matter: the web app finds every object by name, recolours materials by name and joins track pieces using the `socket_*` empties. If something can't be done as written, keep the name, the origin and the socket positions, and simplify the shape.

---

## Block 0: style and rules (paste first, every session)

```text
You are modelling game-ready assets in Blender for a web 3D scene (three.js, glTF). All assets belong to ONE consistent style and will be seen mostly FROM ABOVE: a top-down or steep isometric camera (pitch 50–90°), at small size on screen.

STYLE
- Low-poly, friendly, toy-like miniature world. Clean, matte and soft, like a cosy illustration (Airbnb / Monument Valley / Mini Metro feel). Not realistic, not glossy, not over-detailed.
- Vehicles and buildings: chunky simple volumes with soft rounded edges (Bevel modifier, width 0.03–0.10 m, 2–3 segments), smooth shading with "Shade Auto Smooth" at 30°. Proportions slightly cute and stubby: rounded corners, big windows, big readable roofs.
- Nature (trees, rocks): faceted low-poly with flat shading, like stylised paper-craft pines.
- Materials: Principled BSDF with a flat base colour only. Roughness 0.7, Metallic 0, Specular 0.3. NO image textures, NO procedural noise, NO normal maps, NO emission unless stated. Colour blocks, not gradients.
- Palette (use these hex values unless an asset says otherwise):
  warm orange #F2A03D, sunflower yellow #F6C453, cream #F3E6C8, slate periwinkle #6F79B8, deep slate #3B4266, steel grey #9AA3AE, sleeper brown #8A5A3B, gravel warm grey #B9B1A3, pine green #2F7D5B, dark pine #1F5E47, autumn orange #D9822B, signal red #D64545, signal green #3FA66B, ink brown #4A3428, snow white #F7F9FB.
- Readability from above: the TOP surfaces (roofs, tops, flat faces) carry the identity colours. Avoid thin parts under 0.03 m. Everything must be distinguishable as a silhouette and by roof colour from directly above.

UNITS AND AXES
- 1 Blender unit = 1 metre of this miniature world. Z is up. Every asset faces +Y (its "forward" direction is +Y, so a train's nose points to +Y and a track runs from the origin towards +Y).
- The ground is Z = 0. The top of the rails is at Z = 0.14 (the track spec below defines it).

NAMING AND STRUCTURE (very important)
- Each asset is one root EMPTY named exactly as given (e.g. "track_straight"), with all its meshes parented to it. Mesh names are given in each asset; keep them.
- The root empty's location is the asset's origin as specified. Put the asset's root at world (0,0,0) while modelling; when a batch is done, line the roots up along +X every 6 m so they don't overlap in the file.
- Material names are given in each asset and are SHARED across assets (e.g. every train uses "Body", "Accent", "Window"). The web app recolours by material name, so do not rename, merge or duplicate them (no "Body.001"). If Blender creates ".001" duplicates, merge them back.
- Connection points are EMPTIES (Plain Axes, size 0.1) named "socket_in", "socket_out", "socket_branch", parented to the root. Their position is the centreline of the track at ground level (Z = 0) and their local +Y axis points in the direction a train LEAVES through that socket (socket_in points backwards, -Y, out of the piece).
- Apply scale and rotation on every mesh (Ctrl+A). No modifiers left unapplied at export. No cameras, no lights in the exported file.

BUDGET
- Keep it light: triangles per asset are given in each block (hard maximum). Prefer fewer faces with good bevels over many small details.

PREVIEW (after each asset)
- Render two 1024 px PNG previews on a neutral light grey background (#E9E6DF) with a soft sun light: (1) orthographic top view, (2) isometric view (camera pitch 55°, yaw 45°). Save as <asset_name>_top.png and <asset_name>_iso.png next to the .blend.

EXPORT (per batch, when asked)
- File > Export > glTF 2.0 (.glb). Include: Selected objects (select the batch's root empties with children), Custom Properties ON, Cameras OFF, Punctual Lights OFF. Transform: +Y Up ON. Geometry: Apply Modifiers ON, UVs ON, Normals ON, Materials: Export. Compression OFF.
```

---

## Batch A: track kit → `tracks.glb`

The tracks are a modular kit, like a toy train set. The web app snaps pieces together at their sockets to draw each startup's path, so the dimensions below are exact. Look at the "rail pieces" reference: straight, curve, switch (turnout), buffer stop.

### A0. Track cross-section (paste before A1–A6)

```text
TRACK SPECIFICATION (shared by every track piece, must be identical so pieces join seamlessly)
- Centreline: the track runs along its centreline. Rails sit at X = -0.25 and X = +0.25 from the centreline (gauge 0.50 m, measured rail centre to rail centre).
- Ballast bed (mesh "Bed", material "Gravel" #B9B1A3): a low flat strip 0.90 m wide, Z 0.00 → 0.03, with slightly bevelled long edges (0.01). It follows the centreline. The ends of the bed are cut square (perpendicular to the centreline) exactly at the piece ends, so two pieces meet with no gap and no overlap.
- Sleepers (mesh "Sleepers", material "Sleeper" #8A5A3B): wooden blocks 0.80 m long (across the track) × 0.12 m wide × 0.05 m tall, Z 0.03 → 0.08, small bevel 0.01. Spacing 0.25 m along the centreline. The FIRST sleeper centre is 0.125 m from the piece start and the last is 0.125 m before the piece end (so the spacing stays 0.25 m across joins). On curves, sleepers are radial (perpendicular to the curve).
- Rails (mesh "Rails", material "Rail" #9AA3AE): two continuous bars 0.05 m wide × 0.06 m tall, Z 0.08 → 0.14, top edges rounded (bevel 0.015). They run the full length of the piece and end flush with the piece ends.
- From above, the track must read clearly as: grey bed, brown sleepers, two light rails.
- Origin (root empty) = start of the centreline at Z = 0. The piece extends towards +Y.
- Sockets: "socket_in" at the origin, its +Y axis pointing to -Y (backwards out of the piece). "socket_out" at the end of the centreline, its +Y axis pointing in the direction of travel at the end.
```

### A1. Straight

```text
Create the root empty "track_straight": a straight piece of track, 2.00 m long, following the TRACK SPECIFICATION exactly (8 sleepers). Meshes: "Bed", "Sleepers", "Rails". Sockets: socket_in at (0,0,0) facing -Y; socket_out at (0, 2.00, 0) facing +Y. Max 800 triangles.
```

### A2. Short straight

```text
Create "track_straight_short": identical to track_straight but 1.00 m long (4 sleepers). socket_out at (0, 1.00, 0) facing +Y. Max 450 triangles.
```

### A2b. Sync straight

```text
Create "track_straight_sync": identical to track_straight but exactly 2.2961 m long (the length of a switch's straight route; ≈ 9 sleepers, keep the 0.25 m spacing from the start and let the last gap be shorter). socket_out at (0, 2.2961, 0) facing +Y. Max 900 triangles.
```

### A3. Curve left

```text
Create "track_curve_left": a curved piece turning LEFT (towards -X) by exactly 22.5°, centreline radius 6.00 m, following the TRACK SPECIFICATION (radial sleepers at 0.25 m spacing along the centreline, ≈ 9 sleepers; rails and bed follow the arc smoothly with at least 12 segments).
Geometry: the arc's centre is at (-6.00, 0, 0). The centreline starts at (0,0,0) heading +Y and ends at (-0.4567, 2.2961, 0) heading 22.5° to the left of +Y.
Sockets: socket_in at (0,0,0) facing -Y. socket_out at (-0.4567, 2.2961, 0), rotated +22.5° around Z (so its +Y points along the track's end direction). Max 1500 triangles.
```

### A4. Curve right

```text
Create "track_curve_right": the exact mirror of track_curve_left across the YZ plane (turns RIGHT, towards +X, by 22.5°, radius 6.00 m, arc centre at (+6.00, 0, 0)). End of centreline at (+0.4567, 2.2961, 0). socket_out rotated -22.5° around Z. Rebuild it as its own mesh (don't use negative scale). Same mesh and material names. Max 1500 triangles.
```

### A5. Switch (turnout)

```text
Create "track_switch_left": a simplified railway switch where one track splits in two. Toy-train-set style, NOT a realistic turnout: no moving blades, no frog detail.
- Straight route: the same as a straight piece, 2.2961 m long (centreline from (0,0,0) to (0, 2.2961, 0)).
- Branch route: the same arc as track_curve_left (radius 6.00 m, 22.5° to the left, centre at (-6.00, 0, 0)), from (0,0,0) to (-0.4567, 2.2961, 0).
- Both routes share one wider ballast bed that covers both (merge the outlines). Sleepers: near the start, where the routes overlap, use long sleepers that span both routes; further along, separate sleepers for each route. Rails of both routes are continuous and may cross/overlap near the start; keep it clean from above.
- A small switch lever box (mesh "Lever", material "Accent" #F6C453 box 0.20×0.15×0.12 m with a dark slate handle) beside the track at (0.55, 0.40, 0) on the right side.
- Meshes: "Bed", "Sleepers", "Rails", "Lever".
- Sockets: socket_in at (0,0,0) facing -Y; socket_out at (0, 2.2961, 0) facing +Y; socket_branch at (-0.4567, 2.2961, 0) rotated +22.5° around Z. Max 2500 triangles.
Then create "track_switch_right" as the separate mirrored version (branch turns right, towards +X; lever on the left side at (-0.55, 0.40, 0); socket_branch at (+0.4567, 2.2961, 0) rotated -22.5°).
```

### A6. Dead end (buffer stop)

```text
Create "track_end": where a startup's train line ends for good. A 1.00 m short straight track (TRACK SPECIFICATION, 4 sleepers) that ends in a simple buffer stop. Simplified from a real buffer stop: no rust, no bolts, no tiny detail.
- Buffer stop (mesh "Buffer"), standing on the rails at the far end (centred at Y = 0.85): a sturdy frame of two diagonal struts per side (material "Frame", deep slate #3B4266), a horizontal beam 0.70 m wide × 0.12 m × 0.12 m at Z 0.22–0.34 (material "Frame"), and two round buffers facing -Y (the incoming train): cylinders Ø 0.12 m, 0.10 m long, with a cream face (material "Trim" #F3E6C8).
- Sign (mesh "Sign"): a white rectangular board 0.80 m × 0.22 m × 0.03 m (material "SignWhite" #F7F9FB) on top of the beam, Z 0.40–0.62, facing -Y, with two vertical red bands (material "SignRed" #D64545) each 0.12 m wide at 1/4 and 3/4 of its width. TILT the sign back by 35° (top leaning towards +Y) so it is visible from above.
- From above it must read clearly as "the line stops here": also paint the last two sleepers in alternating red/white stripes (materials "SignRed" and "SignWhite") on their top faces, and give the beam's top face the red/white pattern too.
- The rails end at the buffer; there is nothing beyond Y = 1.00.
- Meshes: "Bed", "Sleepers", "Rails", "Buffer", "Sign". Socket: socket_in at (0,0,0) facing -Y. NO socket_out. Max 2000 triangles.
```

Export Batch A: select the roots `track_straight`, `track_straight_short`, `track_straight_sync`, `track_curve_left`, `track_curve_right`, `track_switch_left`, `track_switch_right`, `track_end` with children → `tracks.glb`.

---

## Batch B: trains → `trains.glb`

Two families must never be confused, even from straight above at small size:

- **Our startup's train**: warm, saturated, glossy-toy feel (orange body, yellow roof), with a hero emblem on the locomotive roof.
- **Twin trains** (the startups that tried before): same friendly shapes but cool and muted by default (periwinkle). The app recolours each twin's `Accent` (roof) so twins differ from each other, and greys out dead ones.

All train cars share: width 0.62 m, wheels on the rails (gauge 0.50 m), wheel bottoms at Z = 0.14 (rail top), body Z ≈ 0.22 → 0.72, rounded "bubbly" corners like the orange reference train (bevel 0.08–0.10 m, 3 segments). Couplers: the car's front and back faces end exactly at the given length; leave a 0.12 m gap between cars (the app places them).

### B0. Train shared spec (paste before B1–B4)

```text
TRAIN SPECIFICATION (all cars)
- Car origin (root empty) = centre of the car's footprint at Z = 0.14 (the rail top), so the wheels' lowest point is exactly at the origin height. The car faces +Y.
- Body width 0.62 m (X from -0.31 to +0.31). Undercarriage (mesh "Chassis", material "Undercarriage" #3B4266) from Z 0.14 to 0.24, slightly narrower (0.56 m). Two simple bogies, each with 2 visible chunky wheels per side (mesh "Wheels", material "Wheel" #3B4266, Ø 0.12 m), centred at Y = ±(length/2 − 0.30).
- Body (mesh "Body", material "Body") Z 0.24 → 0.66 with soft, generously rounded vertical edges (bevel 0.08) like a toy. A horizontal stripe band (mesh "Stripe", material "Accent") 0.06 m tall around the body at Z 0.40.
- Roof (mesh "Roof", material "Accent"): slightly domed, overhanging the body by 0.02 m, Z 0.66 → 0.74. The roof is the most important surface: it is what we see from above.
- Roof panel (mesh "RoofPanel", material "RoofPanel" white #F7F9FB): a flat, slightly raised (0.005 m) rounded rectangle on top of the roof, 0.36 m wide × 50% of the car length, centred. UV-unwrap it to fill the full 0–1 UV square (U across the width, V along the length, top of the image towards +Y). The app paints a label/number into it.
- Windows (mesh "Windows", material "Window" #2F355A, slightly darker and a bit glossier: roughness 0.35): rounded rectangles inset 0.01 m into the body sides; cream window frames (mesh "Trim", material "Trim" #F3E6C8).
- Default colours of the materials in this file: "Body" #6F79B8 periwinkle, "Accent" #9AA6D6 light periwinkle (these are the TWIN defaults; the app sets our train's colours).
```

### B1. Locomotive

```text
Create "train_loco", length 1.70 m (Y from -0.85 to +0.85), following the TRAIN SPECIFICATION. Friendly rounded nose at +Y like the orange reference tram: a big two-pane windscreen (mesh "Windows") on a softly rounded front, two round headlights low on the front (mesh "Lights", material "Light" cream #FFF3C4, set Emission strength 0.5 with the same colour), a small rounded cab vent/chimney on the roof near the back (mesh "Vent", material "Undercarriage"). Side doors as slightly inset rounded panels with a thin trim line. Roof panel covers the back 50% of the roof (the front part has the vent and the windscreen top). Max 4000 triangles.
```

### B2. Passenger wagon

```text
Create "train_wagon", length 1.60 m, following the TRAIN SPECIFICATION. A row of 4 rounded windows per side, a door near each end, flat rounded ends (no nose). Roof panel centred, 50% of the length. Max 3000 triangles.
```

### B3. Cargo wagon (revenue)

```text
Create "train_cargo", length 1.60 m: an open-top freight wagon following the TRAIN SPECIFICATION for chassis, wheels and stripe, but instead of a closed body: low walls (material "Body") Z 0.24 → 0.50 with rounded top edges, open at the top. Inside, a separate mesh "Cargo": a heap of chunky gold coins (flattened cylinders Ø 0.12 m, 0.03 m thick, material "Gold" #F2C14E, roughness 0.4, metallic 0.3), slightly piled up in the middle, visible from above. The "Cargo" mesh must be a separate object so the app can hide it or scale it (revenue). No roof, no roof panel on this one. Max 3000 triangles.
```

### B4. Hero emblem (our startup only)

```text
Create "emblem_hero": a roof emblem that the app places on OUR locomotive's roof so it stands out from every twin, from straight above. A round badge Ø 0.40 m, 0.03 m thick (mesh "Badge", material "Trim" cream #F3E6C8) with a raised five-point star 0.28 m wide (mesh "Star", material "HeroStar" warm orange #F2A03D) and a thin orange outer ring. Origin at the bottom centre of the badge. Facing up (+Z). Max 600 triangles.

Also create "emblem_ghost": the twins' roof marker. A flat rounded-square plate 0.30 × 0.30 × 0.02 m (mesh "Plate", material "Trim") with a raised simple clock icon (circle + two hands; mesh "Icon", material "Accent"), meaning "from the past". Origin bottom centre, facing up. Max 500 triangles.
```

Export Batch B: `train_loco`, `train_wagon`, `train_cargo`, `emblem_hero`, `emblem_ghost` → `trains.glb`. Preview tip: render one group with all materials recoloured to orange #F2A03D (Body) and yellow #F6C453 (Accent), plus the hero emblem, next to the default periwinkle group, to check the two families are obviously different from above.

---

## Batch C: tickets and stamps → `tickets.glb`

An investor gets ONE ticket per startup train: the pass to board it. The startup stamps it when it says yes. Keep the "curly" scalloped edges of the paper tickets in the references (perforated, stamp-like edges, plus round notches at the short ends), turned into a thin 3D object.

### C1. Ticket

```text
Create "ticket": a single train ticket as a thin 3D paper card, toy-like, readable from above (it lies flat, face up +Z).
- Size 1.60 m (X) × 0.80 m (Y) × 0.02 m thick (it is shown scaled down in the app; keep these proportions). Origin at the centre of the bottom face.
- Outline: the long edges (top and bottom) are scalloped like a postage stamp: small round bites Ø 0.06 m every 0.10 m. Each short edge has one large semicircular notch Ø 0.24 m in the middle (like the brown "All aboard" ticket reference). Soft rounded edges (bevel 0.004).
- A very slight paper curl: the two short ends lifted by 0.015 m (gentle bend, no wrinkles).
- Mesh "Paper" (material "Paper" cream #F3E6C8) is the whole card.
- Stub: the right 25% of the ticket (X from +0.40 to +0.80) is the stub, separated by a perforation line: a row of small round holes Ø 0.02 m every 0.05 m going right through the card (or a printed dotted line if holes are too heavy).
- Mesh "Border" (material "Ink" #4A3428): a thin printed double border inset 0.05 m from the edge, following the outline loosely (straight lines are fine), raised 0.001 m.
- Mesh "Face" (material "TicketFace" #FFFFFF): a flat rectangle on top of the main part (X from -0.72 to +0.34, Y from -0.30 to +0.30), raised 0.001 m, UV-unwrapped to fill the 0–1 UV square exactly (U left→right, V bottom→top). The app paints the ticket text into it (startup codename, fare, date).
- Mesh "StubFace" (material "TicketFace"): same idea for the stub area (X from +0.46 to +0.74, Y from -0.30 to +0.30), its own 0–1 UV square.
- Mesh "Punch": a single round punched hole Ø 0.06 m through the stub at (0.60, 0.20) as a separate dark disk (material "Ink") lying just above the surface, so the app can show or hide it ("fare paid").
Max 3000 triangles.
```

### C2. Stamps

```text
Create three rubber-stamp imprints that lie on the ticket face, like ink stamps: flat, raised only 0.002 m, slightly irregular ink edges (a few small gaps in the outlines, like a real stamp), each rotated about -8° around Z. Text must be real geometry made from a Blender Text object converted to mesh (Font: a bold condensed sans serif or a slab serif), all caps, spaced and centred so it is legible at small size from above. Origin at the centre of each stamp, bottom face at Z = 0. Each stamp has its own material so the app can fade it in.

1. "stamp_boarded" (material "StampBoarded" deep red #B83A3A): round double-ring stamp Ø 0.50 m. Text curved along the ring: "SLIDING DOORS • ALL ABOARD •". In the centre: a tiny train front icon (rounded rectangle with two windows and two lights) above the word "BOARDED". Meaning: the startup accepted this investor.
2. "stamp_returned" (material "StampReturned" slate blue #4F5B93): a rounded rectangle 0.56 × 0.24 m with a double border and the text "RETURNED", with a small curved back-arrow icon on the left. Meaning: the startup said no and the fare goes back.
3. "stamp_funded" (material "StampFunded" green #2E8B57): an oval 0.54 × 0.32 m with a double border, a small coin icon (circle with a "€") on top and the text "FUNDED" below. Meaning: the investor put money in.

Also create "stamper": the rubber stamp tool the startup uses (used in the stamping animation). A chunky wooden handle (rounded knob on top Ø 0.16 m, neck, material "Wood" #B9844F), a base block 0.30 × 0.30 × 0.10 m (material "Accent"), and a dark rubber pad underneath (material "Undercarriage"). Total height 0.45 m. Origin at the centre of the rubber pad's bottom face. From above: the round knob and the coloured base must read clearly. Max 1500 triangles.
Each stamp: max 3000 triangles.
```

Export Batch C: `ticket`, `stamp_boarded`, `stamp_returned`, `stamp_funded`, `stamper` → `tickets.glb`.

### Batch C v2: changes to the existing tickets (ticket model in design/tickets.md)

Run these on the existing `tickets.blend`, in order, then re-export `tickets.glb`.

#### C3. Printed text on the ticket

```text
Modify the existing "ticket" (keep its outline, notches, perforation, "Border", "Punch" and all material names).
1. Make room for printed text by resizing the two blank areas (keep each one's UV filling the full 0–1 square after resizing):
   - "Face": X from -0.72 to +0.34, Y from -0.17 to +0.17.
   - "StubFace": X from +0.46 to +0.74, Y from -0.12 to +0.12.
2. Add printed text: Blender Text objects converted to mesh, raised 0.001 m above the paper, material "Ink" #4A3428, a bold condensed sans serif, ALL CAPS, slightly letter-spaced, centred unless stated. Each line is its own mesh with the name given:
   - "Header": "SLIDING DOORS RAILWAY", text height 0.065 m, centred in the main area at Y = +0.255, with a small train-front icon on its left (rounded rectangle with two windows and two round lights, 0.07 m tall), part of the same mesh.
   - "Subline": "ADMIT ONE INVESTOR", text height 0.032 m, at Y = +0.195, centred in the main area.
   - "Guarantee": "ANSWER GUARANTEED WITHIN 7 DAYS", text height 0.030 m, at Y = -0.205, centred in the main area.
   - "FinePrint": "REVENUE SHARE · NOT A LOAN · PAID WITH CREEM", text height 0.022 m, at Y = -0.255, centred in the main area.
   - "Serial": "Nº 000271", text height 0.030 m, on the stub at X = +0.53, Y = +0.27, left-aligned (the punch hole at (0.60, 0.20) stays where it is).
   - "Barcode": on the stub, 16 vertical bars of varied widths (0.004–0.012 m) between X = +0.49 and +0.71, Y from -0.29 to -0.16, material "Ink".
3. Nothing may overlap "Face" or "StubFace": the app writes text there.
Keep the ticket under 6000 triangles: if the text is too heavy, use a simpler font or decimate the text meshes lightly. Render ticket_top.png and ticket_iso.png again.
```

#### C4. Startup invitation variant

```text
Duplicate the finished "ticket" (with all its children) into a new root empty "ticket_invite", placed 3 m to the right of "ticket". It is the same ticket, issued by the startup instead of the investor.
- Give its paper a NEW material "PaperInvite", pale blue #DCE7F3 (do not change the "Paper" material of the original ticket).
- Replace its "Subline" text with "STARTUP INVITATION · ADMIT ONE INVESTOR" (same height, 0.032 m, same position).
- Everything else is identical (Header, Guarantee, FinePrint, Serial, Barcode, Border, Face, StubFace, Punch, same material names). Child objects will get ".001" suffixes in Blender: that is fine, the app matches child names by prefix. Material names must stay exact (except the new "PaperInvite").
Render ticket_invite_top.png and ticket_invite_iso.png.
```

#### C5. Stamps: change RETURNED, add DECLINED

```text
1. Modify "stamp_returned": it now means "nobody answered within 7 days". Replace the curved back-arrow with a small clock icon (circle with two hands, same height as the arrow) and add a second, smaller line "NO ANSWER · 7 DAYS" (text height 40% of "RETURNED") under "RETURNED", inside the double border. Keep its shape, colour and material "StampReturned".
2. Create "stamp_declined" (material "StampDeclined", charcoal #4A4F5C) in the same style as the other stamps (flat, raised 0.002 m, slightly irregular ink gaps, rotated -8° around Z, origin at the centre, bottom at Z = 0): a regular OCTAGON outline 0.50 m wide with a double border, a small circle-with-a-diagonal-slash icon at the top, the word "DECLINED" in the middle, and a small line "ANSWER GIVEN" under it. From above, its octagon shape must be clearly different from BOARDED (round), RETURNED (rectangle) and FUNDED (oval). Max 3000 triangles.
"stamp_boarded" and "stamp_funded" stay as they are.
Render the new and changed stamps (top and iso).
```

Export Batch C again: `ticket`, `ticket_invite`, `stamp_boarded`, `stamp_declined`, `stamp_returned`, `stamp_funded`, `stamper` → `tickets.glb` (overwrite).

---

## Batch D: stations → `stations.glb`

Not fancy: small, cute, readable roofs. Like the periwinkle station in the reference, simplified.

### D0. Station shared spec

```text
STATION SPECIFICATION
- The station stands BESIDE a straight track: the track centreline is the Y axis, the station is on the +X side.
- Origin (root empty) = a point on the track centreline (X = 0, Z = 0) at the middle of the platform along Y. So placing the station at a point of the track puts the platform next to it.
- Platform (mesh "Platform", material "Platform" cream #F3E6C8 with a thin edge strip, material "Trim" white): a slab from X 0.50 to 1.30, Z 0 → 0.18, length along Y as given. A yellow safety line on the track edge (material "Accent").
- Building (meshes "Walls" material "Walls", "Roof" material "Accent", "Windows" material "Window", "Doors" material "Trim"): behind the platform (X from 1.30 outward). Pitched roof with a generous overhang over the platform; the roof is the identity colour seen from above. Arched windows and doors like the reference.
- Roof panel (mesh "RoofPanel", material "RoofPanel" white): a flat rounded rectangle lying on the roof's top (on one roof slope, or on a small flat top ridge strip), UV-unwrapped to the 0–1 square, where the app paints the station's name/initial. It must be clearly visible from above.
- Default colours: "Walls" #6F79B8, "Accent" #F2A03D (the app recolours both per station).
```

### D1. Investor station

```text
Create "station_small": STATION SPECIFICATION with platform length 3.0 m and a small building 2.0 m (Y) × 1.1 m (X) × 1.0 m tall walls plus roof (peak ≈ 1.6 m). One round clock on the gable (mesh "Clock", material "Trim", hands in "Undercarriage"). A small bench on the platform. Max 4000 triangles.
```

### D2. Home station (our startup)

```text
Create "station_home": like station_small but wider (platform 4.0 m, building 3.0 m × 1.3 m, walls 1.1 m) and with a ticket booth window (mesh "Booth": a rounded window with a little awning in "Accent" and a small "TICKETS" sign made from a text object converted to mesh). Two arched doors facing the platform with short ramps (like the reference). Max 6000 triangles.
```

Export Batch D: `station_small`, `station_home` → `stations.glb`.

---

## Batch E: nature → `nature.glb`

Few, simple, faceted. Arctic/Lapland mood: pines mostly. Keep the scene uncrowded.

```text
Create these faceted low-poly nature pieces (flat shading, no bevels, origin at the centre of the base at Z = 0, each with a separate snow cap mesh "Snow" (material "Snow" #F7F9FB) that sits on top and can be hidden by the app):
1. "pine_tall": stacked 3-tier pine, height 1.6 m, base Ø 0.8 m, foliage material "Pine" #2F7D5B, short trunk material "Trunk" #8A5A3B. ≤ 300 triangles.
2. "pine_small": 2-tier pine, height 0.9 m, foliage material "PineDark" #1F5E47. ≤ 200 triangles.
3. "pine_autumn": like pine_tall but foliage material "Autumn" #D9822B, height 1.3 m. ≤ 300 triangles.
4. "tree_round": a round low-poly tree (icosphere crown Ø 0.7 m, 1 subdivision, material "Leaf" #8CC66A) on a thin trunk, height 1.1 m. ≤ 250 triangles.
5. "rock_a" (≈ 0.5 × 0.4 × 0.3 m) and "rock_b" (≈ 0.3 × 0.3 × 0.2 m): chunky faceted rocks, material "Rock" #A9A49B. ≤ 120 triangles each.
6. "bush": 3 merged low-poly spheres, Ø 0.45 m, material "Leaf". ≤ 150 triangles.
From above, the pines must read as star-like/round green blobs with a darker centre; that's fine.
```

---

## Batch F: story props → `props.glb` (after A–E)

```text
1. "signal_post": a railway signal that tells whether a cause of failure is still around. A thin post (material "Frame" #3B4266) 0.9 m tall on a small square base, with a rounded signal head (material "Frame") holding three round lamps stacked vertically facing -Y: meshes "LampRed", "LampYellow", "LampGreen" (materials with the same names, colours #D64545, #F6C453, #3FA66B, Emission strength 0 by default; the app lights one). On top of the head, a flat round cap Ø 0.22 m (mesh "LampTop", material "LampTop" #9AA3AE) that the app colours with the active state, so the signal state is visible from above. Origin at the base centre. ≤ 1200 triangles.
2. "storm_cloud": a chunky low-poly cloud (5–7 merged flattened icospheres), 1.4 × 0.8 × 0.5 m, material "Cloud" #6B7080, flat shading, with a separate lightning bolt mesh "Bolt" (material "Bolt" #F6C453, Emission 0.8) hanging under it. Origin at the cloud's bottom centre. ≤ 800 triangles. Meaning: a cause that killed a twin is back in the news.
3. "coin": one gold coin Ø 0.25 m, 0.05 m thick, with a raised "€" on both faces (text converted to mesh), material "Gold" #F2C14E (roughness 0.4, metallic 0.3). Origin at its centre, standing upright (face towards -Y). ≤ 600 triangles. Meaning: a sale.
4. "milestone_flag": a small flag on a pole (pole material "Frame", flag material "Accent", 0.6 m tall) planted beside the track to mark a month on the timeline. The flag cloth has a separate mesh "FlagCloth", UV-unwrapped 0–1, where the app paints the month. Origin at the pole base. ≤ 300 triangles.
```

---

## Checklist before sending files to the web app

- [ ] Root empty names exactly as in this file; meshes and materials named as given, no `.001` duplicates.
- [ ] Track pieces: sockets present and in the right place (test: snap a curve's socket_in onto a straight's socket_out; 4 left curves make a 90° turn; curve-left + curve-right makes a sideways shift of 0.913 m over 4.592 m with no gap).
- [ ] Trains: wheels sit at the origin height; our-train colour test render clearly differs from the twin default.
- [ ] Every `RoofPanel`, `Face`, `StubFace`, `FlagCloth` mesh has a clean 0–1 UV square.
- [ ] Top-view previews checked: every asset recognisable from above at small size.
- [ ] Exported `.glb` files in `web/public/models/`: `tracks.glb`, `trains.glb`, `tickets.glb`, `stations.glb`, `nature.glb`, `props.glb`.
