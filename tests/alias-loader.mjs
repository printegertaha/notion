import { register } from "node:module";
import { pathToFileURL } from "node:url";

const rootUrl = pathToFileURL(process.cwd() + "/").href;

const loaderCode = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith("@/")) {
    return nextResolve(${JSON.stringify(rootUrl)} + specifier.slice(2), context);
  }
  return nextResolve(specifier, context);
}
`;

register(`data:text/javascript;base64,${Buffer.from(loaderCode).toString("base64")}`);
