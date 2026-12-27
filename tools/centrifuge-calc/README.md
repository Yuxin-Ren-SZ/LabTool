# Centrifuge Calculator

Convert a centrifuge setting between × g (RCF), RPM, rev/s, rad/s and m/s² for your rotor. Part of the [LabTools](../../) collection.

## Use

1. Enter the speed or force and pick its unit. Changing the unit keeps the number you typed.
2. Enter the rotor radius: from the rotation axis to the bottom of the tube in its spinning position (r<sub>max</sub>). For a swing-out rotor, that is with the bucket swung out.
3. Read the result. A force gives the RPM to set; a speed gives the × g.

RPM ↔ rev/s ↔ rad/s works without a radius.

**Speed steps.** RPM results are rounded to the step your centrifuge offers (1, 10, 50 or 100). All values shown are for the rounded speed. A warning appears when rounding changes the force by more than 5 %.

**Maximum speed** (optional). The result turns red when the setting is too fast for the rotor. Follow the rotor manual: limits also depend on tubes, adapters, load density and rotor age, which this tool does not know.

**Saved rotors.** Pick a centrifuge and rotor from the dropdowns, or type new names into them, fill in the radius and maximum speed, and click **Save rotor**.

- Every rotor belongs to one or more centrifuges. Picking a centrifuge lists the rotors that fit it first, and the other way round. Picking one that is not saved for it switches the other field.
- To add a saved rotor to another centrifuge, type both names and save. The radius is shared; the maximum speed is stored for each centrifuge.
- Changing saved values asks first. **Delete** removes the rotor from the centrifuge shown.

LabTools ships no rotor data; take the values from your rotor's manual.

## Formulas

```text
ω   = 2π × RPM ÷ 60
RCF = ω² × r ÷ 9.80665 m/s²
RCF ≈ 1.118 × 10⁻⁵ × r (cm) × RPM²
```

Example: 300 × g at 168 mm is 1,264 RPM.

## Data handling and storage

Everything stays in this browser, in `localStorage`:

- `labtools:centrifuge-calc:session:v1`: the current fields, restored on reload
- `labtools:centrifuge-calc:rotors:v1`: saved rotors, each with its centrifuges; **Reset** keeps them, the hub's **Clear all data** removes them

The tool has no Workbench items.
