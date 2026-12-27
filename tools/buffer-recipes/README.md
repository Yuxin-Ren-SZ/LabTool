# Buffer Recipes

Find a common buffer, stock solution or growth medium, choose the reagents you have, and get the amounts and steps. Part of the [LabTools](../../) collection.

## Use

1. **Find it.** Start typing anywhere on the page. Part of a name is enough (`pbst`, `tris gly`), and so is a use (`western`) or an ingredient (`na2hpo4`). Enter opens the first result. The category menu and the tags narrow the list; **Browse all** brings back the full index.
2. **Set the batch**: volume, strength (for example 1× or 10×) and version (pH, detergent, broth or plates). The target pH is shown beside them.
3. **Say what you have.** In the ingredient table, match each row to the label on your bottle: anhydrous or a hydrate, free acid or salt, solid or stock. For a stock that is not listed, choose **Another stock…** and enter its concentration. The amount is on the same row. Yellow rows still need a choice; the steps appear once every row has one.
4. **Read, copy or print** the recipe. The source link is under the recipe name.

The tool remembers the last bottle you chose for each chemical and marks it "Your last choice". Check it against the label. **Fill in the usual ones** picks common forms for the rest and does not remember them.

Choices under **Not the same salt or detergent** change the buffer (potassium for sodium phosphate, Triton X-100 for NP-40) and show a warning.

## pH

The tool does not predict pH. It tells you the target and whether the chosen form needs acid or base; use a pH meter.

## Your own recipes

**New recipe** starts empty; **Duplicate and edit** copies the open one. Enter final concentrations at 1×. Known chemicals bring their hydrates and stocks; for others, add the molecular weight if the amount is in M or mM.

## Calculation

```text
mass (g)    = concentration (mol/L) × molecular weight (g/mol) × volume (L)
volume      = final concentration ÷ stock concentration × batch volume
```

The molecular weight includes the water of a hydrate. % w/v and g/L amounts refer to the first form listed; another hydrate is weighed for the same number of moles. Unit conversion comes from the shared dilution core (`assets/js/labtools-dilution.js`).

## Adding a built-in recipe

Add it to `buffer-data.js`; the file header explains the fields. Built-in recipes are those most labs make the same way, and each needs a source link (unit-tested). Do not rename ids: saved sessions refer to them.

## Data handling and storage

Everything stays in this browser, in `localStorage`:

- `labtools:buffer-recipes:session:v1`: search, open recipe, batch settings and an unsaved draft
- `labtools:buffer-recipes:recipes:v1`: your own recipes; **Reset** keeps them, the hub's **Clear all data** removes them
- `labtools:buffer-recipes:shelf:v1`: the last bottle chosen for each chemical; **Reset** clears it
