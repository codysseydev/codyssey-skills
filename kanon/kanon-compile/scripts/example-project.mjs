// The TypeScript counterpart of buildExample: an example written as a project in a folder of its own. The catalog
// keeps `examples.bad` and `examples.good` as text (kanon-explain prints them); `bad_project` and `good_project`
// say where that text goes in the project and which other files the project holds.

// One problem line per example project that names a file twice. The schema already refuses `..`, `.` and empty
// segments, absolute paths and backslashes, so two spellings of one path cannot differ.
export function checkExampleFiles(catalog) {
  const problems = [];
  for (const { id, entry } of catalog.all ?? []) {
    for (const kind of ['bad', 'good']) {
      const project = entry.examples?.[`${kind}_project`];
      if (!project) continue;
      const paths = [...(project.path === undefined ? [] : [project.path]), ...(project.files ?? []).map((f) => f.path)];
      for (const file of new Set(paths.filter((p, i) => paths.indexOf(p) !== i))) {
        problems.push(`${id}: ${kind}_project names ${file} twice`);
      }
    }
  }
  return problems;
}
