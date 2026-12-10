const documentationRoot = "https://github.com/myconcretelab/gestion/blob/main/";

export default function helpDocumentation(
  file: string,
  section?: string,
): string {
  return `${documentationRoot}${file}${section ? `#${encodeURIComponent(section)}` : ""}`;
}
