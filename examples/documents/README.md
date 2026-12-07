# Example documents

Invented lists, shaped like what a building survey produces, to try the document pipeline with.
Upload them on the Documents screen and analyse them.

| File | What it is | What it shows |
|---|---|---|
| `Tuer-und-Fensterliste_Bestand.xlsx` | Two sheets: 35 doors and frames, 8 window positions | Many instances per product, a title row above the header, a second sheet, numeric cells |
| `Bodenbelaege_Aufmass.csv` | 13 floor-covering positions | Areas and lengths (`m2`, `qm`, `lfm`), German decimals, long texts, two lines whose unit Concore does not know |

Their values for material, manufacturer, condition, reuse decision and product class are real
options of the property set "Potentialanalyse" on Concore staging, so the drafts carry values
Concore can resolve. The column "Raum/Bereich" holds room names, which cannot become Concore's
location property without a lookup and therefore stay with the instance as unmapped attributes.

The files are generated: change `scripts/make-example-documents.ts` and run
`npm run examples:documents`.
