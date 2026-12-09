# Name-day source data

`recurring_namedays.json` and `relative_to_easter.json` are copied unchanged from
[alexstyl/Greek-namedays](https://github.com/alexstyl/Greek-namedays), commit
`255fa1d94460605a4bfd26355e535da85fb92110`. They are released into the public domain under the
Unlicense (see `LICENSE`), so they can be bundled in this repository.

- `recurring_namedays.json`: names and their variants with a fixed date, `"DD/MM"`.
- `relative_to_easter.json`: moveable feasts as `toEaster` days from Orthodox Easter Sunday.

The upstream list was scraped. It has gaps: Άγιος Γεώργιος and Άγιος Μάρκος are missing. Many
names also have several dates. Our corrections live in `../curated.ts`, not in these files, so the
files can be refreshed from upstream as they are.
