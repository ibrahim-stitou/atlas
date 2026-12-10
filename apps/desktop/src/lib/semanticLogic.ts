// Jetons sémantiques LSP : décodage du tableau relatif (5 entiers par jeton).

export interface SemanticToken {
  line: number;
  character: number;
  length: number;
  type: string;
  modifiers: string[];
}

export interface SemanticLegend {
  tokenTypes: string[];
  tokenModifiers: string[];
}

/** `data` : [Δligne, Δcolonne (ou colonne si nouvelle ligne), longueur, type, masque des modificateurs]… */
export function decodeSemanticTokens(data: number[], legend: SemanticLegend): SemanticToken[] {
  const tokens: SemanticToken[] = [];
  let line = 0;
  let character = 0;
  for (let i = 0; i + 4 < data.length; i += 5) {
    const [dLine, dChar, length, typeIndex, mask] = data.slice(i, i + 5);
    if (dLine) {
      line += dLine;
      character = dChar;
    } else character += dChar;
    const type = legend.tokenTypes[typeIndex];
    if (!type) continue;
    const modifiers = legend.tokenModifiers.filter((_, bit) => mask & (1 << bit));
    tokens.push({ line, character, length, type, modifiers });
  }
  return tokens;
}
