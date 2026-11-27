Feature: The pure parts of the jelly renderer
  The renderer draws soft-body pieces with a palette of material colours and cuts sections
  through a packed list of SDF primitives. The app supplies the palette, the primitives and,
  optionally, WGSL hooks; the engine knows nothing about cells.

  Scenario: A palette packs to the layout the shaders read
    Given a variety with a background, a scatter colour and a colour for material 3
    When it is packed for 24 material slots
    Then the packed palette holds 30 vec4s
    And slot 2 is the background in linear colour
    And material 3 has its own colour and material 5 takes the scatter colour
    And the optics slot holds refraction, emissive and gloss

  Scenario: Colours convert between sRGB hex and linear exactly enough to round-trip
    Then every 8-bit grey level survives hex to linear and back

  Scenario: Primitives pack with their op and blend
    Given a body of a union part, a subtracted part and one organelle
    When they are packed
    Then there are three primitives of 12 floats each
    And the subtracted part carries op 1 and its blend
    And the organelle carries op 0

  Scenario: The hidden-material mask survives the float uniform
    Given the materials 0 to 23
    Then their mask is exact as a 32-bit float
    And each of them reads back as hidden
    And a mask asked to hide material 24 is refused

  Scenario: Hooks the app leaves out get the engine's defaults
    When the shader prelude is composed without hooks
    Then it defines every organelle hook once
    And it defines MATERIAL_SLOTS, WALL_MAT and SCAR_MAT
    When the prelude is composed with an app hook for the organelle surface
    Then the app's surface hook is used and the other hooks keep their defaults

  Scenario: Constants are written as WGSL floats
    When the constants a = 2 and b = 0.25 are written
    Then the text declares a as 2.0 and b as 0.25

  Scenario: The prelude declares the G-buffer ids
    When the shader prelude is composed for 24 material slots
    Then it declares GID_NONE, GID_FLOOR, GID_KNIFE, GID_SKIN, GID_ORGANELLE and GID_SECTION with the values gbufferIds gives
    And an organelle id and a section id never collide for any material

  Scenario: The composite hook defaults to the identity
    When the composite hook is composed without an app hook
    Then it defines hookComposite once and returns its colour unchanged
    When the composite hook is composed with an app hook
    Then the app's hook is used and no default is added

  Scenario: The composite alpha hook defaults to opaque
    When the composite hook is composed with only an app colour hook
    Then it defines hookCompositeAlpha once and it returns 1
    When the composite hook is composed with an app alpha hook as well
    Then the app's alpha hook is used and no default alpha is added

  Scenario: The renderer remembers when each cut plane first appeared
    Given a plane clock
    When a piece bounded by plane A is stamped at time 1
    Then plane A's time is 1
    When its two children, bounded by A and by A and a new plane B, are stamped at time 3
    Then A keeps time 1 and B gets time 3
    When no live piece is bounded by B and the frame keeps only A
    And a piece bounded by A and B is stamped at time 9
    Then A keeps time 1 and B is new, at time 9

  Scenario: A cut face has its own frame, the same in TypeScript and in WGSL
    Given a tilted plane and a level plane
    Then each section frame is orthonormal and its origin lies on its plane
    And a point placed at (s, t) in the frame reads back as (s, t)
    And on the level plane v points to −z
    And common.wgsl's sectionCoords uses the same up vectors and the same threshold

  Scenario: The composite can read where and how old a cut face is
    Then the composite module defines gSectionAt
    And the jelly shader writes a third target, with the face's coordinates and age
    And the piece uniform carries each plane's time after its count
