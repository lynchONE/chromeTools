/* 零依赖附件文本提取模块：支持 PDF（FlateDecode + ToUnicode CMap）、OLE2（.doc/.wps）与 DOCX */
(function initCoinDocExtract(globalScope) {
  function bytesToLatin1(bytes) {
    let out = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      out += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return out;
  }

  function latin1ToBytes(str) {
    const out = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) {
      out[i] = str.charCodeAt(i) & 0xff;
    }
    return out;
  }

  async function inflateBytes(rawBytes, format) {
    if (typeof DecompressionStream !== "undefined") {
      const ds = new DecompressionStream(format);
      const writer = ds.writable.getWriter();
      const writePromise = writer.write(rawBytes).then(() => writer.close()).catch(err => err);
      const chunks = [];
      const reader = ds.readable.getReader();
      let total = 0;
      let readError = null;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          total += value.length;
        }
      } catch (err) {
        readError = err;
      }
      const writeError = await writePromise;
      // 部分 PDF 流末尾带有多余换行符，解压流已完成输出但收尾报错，若已读取到有效字节则正常返回
      if (total > 0 && (!readError || /trailing|junk|unexpected/i.test(String(readError?.message || readError?.code || "")))) {
        const out = new Uint8Array(total);
        let offset = 0;
        for (const c of chunks) {
          out.set(c, offset);
          offset += c.length;
        }
        return out;
      }
      throw readError || writeError || new Error("流解压失败");
    }
    if (typeof require === "function") {
      const zlib = require("zlib");
      const fn = format === "deflate-raw" ? zlib.inflateRawSync : zlib.inflateSync;
      return new Uint8Array(fn(Buffer.from(rawBytes)));
    }
    throw new Error("当前运行环境不支持解压缩流");
  }

  async function tryInflateFlate(rawBytes) {
    // 去除流末尾可能多出的空白/换行符
    let end = rawBytes.length;
    while (end > 0 && (rawBytes[end - 1] === 0x0a || rawBytes[end - 1] === 0x0d || rawBytes[end - 1] === 0x20)) {
      end--;
    }
    const candidates = end !== rawBytes.length && end > 2
      ? [rawBytes.subarray(0, end), rawBytes]
      : [rawBytes];
    for (const buf of candidates) {
      try {
        return await inflateBytes(buf, "deflate");
      } catch {}
      try {
        return await inflateBytes(buf, "deflate-raw");
      } catch {}
    }
    return null;
  }

  function decodeUtf16BeHex(hex) {
    const clean = hex.replace(/\s+/g, "");
    if (clean.length === 2) {
      return String.fromCharCode(parseInt(clean, 16));
    }
    let out = "";
    for (let i = 0; i + 3 < clean.length; i += 4) {
      const code = parseInt(clean.slice(i, i + 4), 16);
      out += String.fromCharCode(code);
    }
    return out;
  }

  function parseCMap(cmapText) {
    const map = new Map();
    let maxCodeHexLen = 4;
    const bfcharBlocks = cmapText.matchAll(/beginbfchar([\s\S]*?)endbfchar/g);
    for (const blk of bfcharBlocks) {
      for (const pair of blk[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
        const key = pair[1].toUpperCase();
        if (key.length > maxCodeHexLen) maxCodeHexLen = key.length;
        map.set(key, decodeUtf16BeHex(pair[2]));
      }
    }
    const bfrangeBlocks = cmapText.matchAll(/beginbfrange([\s\S]*?)endbfrange/g);
    for (const blk of bfrangeBlocks) {
      for (const rng of blk[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]+)>|\[([\s\S]*?)\])/g)) {
        const start = parseInt(rng[1], 16);
        const end = parseInt(rng[2], 16);
        const pad = rng[1].length;
        if (pad > maxCodeHexLen) maxCodeHexLen = pad;
        if (end - start > 65535) continue;
        if (rng[3]) {
          let dst = parseInt(rng[3], 16);
          const dstLen = rng[3].length;
          for (let c = start; c <= end; c++, dst++) {
            const key = c.toString(16).toUpperCase().padStart(pad, "0");
            const dstHex = dst.toString(16).padStart(Math.max(4, dstLen), "0");
            map.set(key, decodeUtf16BeHex(dstHex));
          }
        } else if (rng[4]) {
          const targets = [...rng[4].matchAll(/<([0-9A-Fa-f]+)>/g)].map(x => decodeUtf16BeHex(x[1]));
          for (let c = start; c <= end && c - start < targets.length; c++) {
            const key = c.toString(16).toUpperCase().padStart(pad, "0");
            map.set(key, targets[c - start]);
          }
        }
      }
    }
    return { map, codeLen: maxCodeHexLen };
  }

  function decodePdfLiteralString(raw) {
    let out = "";
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (ch !== "\\") {
        out += ch;
        continue;
      }
      i++;
      if (i >= raw.length) break;
      const esc = raw[i];
      if (esc === "n") out += "\n";
      else if (esc === "r") out += "\r";
      else if (esc === "t") out += "\t";
      else if (esc === "b") out += "\b";
      else if (esc === "f") out += "\f";
      else if (esc === "\r") {
        if (raw[i + 1] === "\n") i++;
      } else if (esc === "\n") {
        // 行延续
      } else if (esc >= "0" && esc <= "7") {
        let oct = esc;
        if (raw[i + 1] >= "0" && raw[i + 1] <= "7") oct += raw[++i];
        if (raw[i + 1] >= "0" && raw[i + 1] <= "7") oct += raw[++i];
        out += String.fromCharCode(parseInt(oct, 8));
      } else {
        out += esc;
      }
    }
    return out;
  }

  function decodeHexWithCMap(hex, fontCMap, fallbackCMap) {
    const clean = hex.replace(/\s+/g, "").toUpperCase();
    if (!clean) return "";
    const cmapObj = fontCMap || fallbackCMap;
    if (!cmapObj || cmapObj.map.size === 0) {
      // 无 CMap 时尝试 ASCII / UTF-16BE
      if (clean.startsWith("FEFF")) return decodeUtf16BeHex(clean.slice(4));
      let ascii = "";
      for (let i = 0; i + 1 < clean.length; i += 2) {
        const b = parseInt(clean.slice(i, i + 2), 16);
        if (b >= 0x20 && b <= 0x7e) ascii += String.fromCharCode(b);
      }
      return ascii;
    }

    let out = "";
    const step = (clean.length % 4 === 0 && (cmapObj.codeLen >= 4 || clean.length >= 4)) ? 4 : 2;
    for (let i = 0; i < clean.length; ) {
      let matched = null;
      if (i + 4 <= clean.length) {
        const k4 = clean.slice(i, i + 4);
        if (fontCMap?.map.has(k4)) {
          matched = fontCMap.map.get(k4);
          i += 4;
        } else if (step === 4 && fallbackCMap?.map.has(k4)) {
          matched = fallbackCMap.map.get(k4);
          i += 4;
        }
      }
      if (matched === null && i + 2 <= clean.length) {
        const k2 = clean.slice(i, i + 2);
        if (fontCMap?.map.has(k2)) {
          matched = fontCMap.map.get(k2);
          i += 2;
        } else if (fallbackCMap?.map.has(k2)) {
          matched = fallbackCMap.map.get(k2);
          i += 2;
        }
      }
      if (matched !== null) {
        out += matched;
      } else {
        i += Math.min(step, clean.length - i);
      }
    }
    return out;
  }

  function decodeLiteralWithCMap(literalRaw, fontCMap, fallbackCMap) {
    const str = decodePdfLiteralString(literalRaw);
    if (!fontCMap || fontCMap.map.size === 0) {
      return str;
    }
    // 尝试用单字节或双字节映射；若是纯 ASCII 且 CMap 无命中则保留原字符
    let mapped = "";
    let hits = 0;
    for (let i = 0; i < str.length; i++) {
      const k2 = str.charCodeAt(i).toString(16).toUpperCase().padStart(2, "0");
      if (fontCMap.map.has(k2)) {
        mapped += fontCMap.map.get(k2);
        hits++;
      } else if (i + 1 < str.length) {
        const k4 = k2 + str.charCodeAt(i + 1).toString(16).toUpperCase().padStart(2, "0");
        if (fontCMap.map.has(k4)) {
          mapped += fontCMap.map.get(k4);
          hits++;
          i++;
          continue;
        }
        mapped += str[i];
      } else {
        mapped += str[i];
      }
    }
    if (hits > 0) return mapped;
    return /^[\x09\x0a\x0d\x20-\x7e]+$/.test(str) ? str : "";
  }

  function extractTextFromContentStream(streamText, fontMaps, fallbackCMap) {
    const pieces = [];
    let currentFont = null;
    let lastY = null;

    function pushLineBreak() {
      if (pieces.length && pieces[pieces.length - 1] !== "\n") {
        pieces.push("\n");
      }
    }

    // 按 BT...ET 文本块解析（跨 BT 保留 lastY，避免中英文混排拆成多块时误断行）
    const btBlocks = streamText.matchAll(/\bBT\b([\s\S]*?)\bET\b/g);
    for (const block of btBlocks) {
      const seg = block[1];
      let textMatrixY = 0;
      let hasPositioned = false;
      let i = 0;
      const len = seg.length;
      const numStack = [];
      const blockPieces = [];

      while (i < len) {
        const ch = seg[i];
        // 跳过空白与注释
        if (ch <= " ") {
          i++;
          continue;
        }
        if (ch === "%") {
          while (i < len && seg[i] !== "\n" && seg[i] !== "\r") i++;
          continue;
        }
        // 十六进制字符串 <...>（跳过字典 << >>）
        if (ch === "<") {
          if (seg[i + 1] === "<") {
            i += 2;
            continue;
          }
          const end = seg.indexOf(">", i + 1);
          if (end === -1) break;
          const hex = seg.slice(i + 1, end);
          const fontMap = currentFont ? fontMaps.get(currentFont) : null;
          blockPieces.push(decodeHexWithCMap(hex, fontMap, fallbackCMap));
          i = end + 1;
          continue;
        }
        // 字面量字符串 (...)
        if (ch === "(") {
          let depth = 1;
          let j = i + 1;
          while (j < len && depth > 0) {
            if (seg[j] === "\\") {
              j += 2;
              continue;
            }
            if (seg[j] === "(") depth++;
            else if (seg[j] === ")") depth--;
            j++;
          }
          const lit = seg.slice(i + 1, j - 1);
          const fontMap = currentFont ? fontMaps.get(currentFont) : null;
          blockPieces.push(decodeLiteralWithCMap(lit, fontMap, fallbackCMap));
          i = j;
          continue;
        }
        // 数组 [...]（TJ 操作数，直接递归扫描其中的字符串与大间距数字）
        if (ch === "[") {
          let j = i + 1;
          const fontMap = currentFont ? fontMaps.get(currentFont) : null;
          while (j < len && seg[j] !== "]") {
            if (seg[j] <= " ") {
              j++;
              continue;
            }
            if (seg[j] === "<") {
              const end = seg.indexOf(">", j + 1);
              if (end === -1) break;
              blockPieces.push(decodeHexWithCMap(seg.slice(j + 1, end), fontMap, fallbackCMap));
              j = end + 1;
              continue;
            }
            if (seg[j] === "(") {
              let depth = 1;
              let k = j + 1;
              while (k < len && depth > 0) {
                if (seg[k] === "\\") {
                  k += 2;
                  continue;
                }
                if (seg[k] === "(") depth++;
                else if (seg[k] === ")") depth--;
                k++;
              }
              blockPieces.push(decodeLiteralWithCMap(seg.slice(j + 1, k - 1), fontMap, fallbackCMap));
              j = k;
              continue;
            }
            // 读取 TJ 间距数字（大负值通常代表空格或制表列分隔）
            const numMatch = seg.slice(j).match(/^[-+]?\d*\.?\d+/);
            if (numMatch) {
              const val = parseFloat(numMatch[0]);
              if (val < -600) blockPieces.push(" ");
              j += numMatch[0].length;
              continue;
            }
            j++;
          }
          i = j + 1;
          continue;
        }
        // 名称 /F1
        if (ch === "/") {
          let j = i + 1;
          while (j < len && !/[\s/<>\[\]()%]/.test(seg[j])) j++;
          const name = seg.slice(i + 1, j);
          numStack.push("/" + name);
          i = j;
          continue;
        }
        // 数字或操作符
        let j = i;
        while (j < len && !/[\s/<>\[\]()%]/.test(seg[j])) j++;
        const tok = seg.slice(i, j);
        i = j;
        if (/^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(tok)) {
          numStack.push(parseFloat(tok));
          continue;
        }
        // PDF 文本操作符
        if (tok === "Tf") {
          for (let k = numStack.length - 1; k >= 0; k--) {
            if (typeof numStack[k] === "string" && numStack[k].startsWith("/")) {
              currentFont = numStack[k].slice(1);
              break;
            }
          }
          numStack.length = 0;
        } else if (tok === "Tm") {
          const y = typeof numStack[numStack.length - 1] === "number" ? numStack[numStack.length - 1] : null;
          if (y !== null) {
            if (lastY !== null && Math.abs(y - lastY) > 4) {
              if (blockPieces.length) blockPieces.push("\n");
              else pushLineBreak();
            }
            textMatrixY = y;
            lastY = y;
            hasPositioned = true;
          }
          numStack.length = 0;
        } else if (tok === "Td" || tok === "TD") {
          const dy = typeof numStack[numStack.length - 1] === "number" ? numStack[numStack.length - 1] : 0;
          if (!hasPositioned) {
            // BT 块首次 Td 相当于设定绝对坐标 (tx, ty)
            textMatrixY = dy;
            if (lastY !== null && Math.abs(textMatrixY - lastY) > 4) {
              if (blockPieces.length) blockPieces.push("\n");
              else pushLineBreak();
            }
            lastY = textMatrixY;
            hasPositioned = true;
          } else {
            if (Math.abs(dy) > 4) {
              if (blockPieces.length) blockPieces.push("\n");
              else pushLineBreak();
            }
            textMatrixY += dy;
            lastY = textMatrixY;
          }
          numStack.length = 0;
        } else if (tok === "T*") {
          if (blockPieces.length) blockPieces.push("\n");
          else pushLineBreak();
          numStack.length = 0;
        } else {
          numStack.length = 0;
        }
      }
      const blockStr = blockPieces.join("");
      // 跳过页面底部页脚位置的纯页码数字（A4 页面底部通常 y < 85）
      if (hasPositioned && textMatrixY > 0 && textMatrixY < 85 && /^[—\-–\s]*\d{1,3}[—\-–\s]*$/.test(blockStr.trim())) {
        continue;
      }
      if (blockStr) pieces.push(blockStr);
    }
    return pieces.join("");
  }

  async function extractPdfText(buffer) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    const latin1 = bytesToLatin1(bytes);
    const objects = new Map();
    const objRegex = /(\d+)\s+\d+\s+obj\b([\s\S]*?)endobj/g;
    let m;
    while ((m = objRegex.exec(latin1)) !== null) {
      const id = Number(m[1]);
      const body = m[2];
      const streamMatch = body.match(/\bstream(?:\r\n|\n|\r)/);
      let dict = body;
      let streamBytes = null;
      if (streamMatch) {
        dict = body.slice(0, streamMatch.index);
        const start = streamMatch.index + streamMatch[0].length;
        const end = body.lastIndexOf("endstream");
        if (end > start) {
          const lenMatch = dict.match(/\/Length\s+(\d+)(?!\s+\d+\s+R)/);
          let streamEnd = end;
          if (lenMatch) {
            const declared = start + Number(lenMatch[1]);
            if (declared > start && declared <= end) {
              streamEnd = declared;
            }
          }
          const raw = latin1ToBytes(body.slice(start, streamEnd));
          if (/\/FlateDecode\b/.test(dict)) {
            streamBytes = await tryInflateFlate(raw);
          } else if (!/\/Filter\b/.test(dict)) {
            streamBytes = raw;
          }
        }
      }
      objects.set(id, { id, dict, streamBytes });
    }

    // 1. 解析全部 ToUnicode CMap 对象，并按对象 ID 索引
    const cmapsByObjId = new Map();
    const mergedMap = new Map();
    let mergedCodeLen = 4;
    for (const [id, obj] of objects) {
      if (!obj.streamBytes) continue;
      const text = bytesToLatin1(obj.streamBytes);
      if (text.includes("begincmap") || text.includes("beginbfchar") || text.includes("beginbfrange")) {
        const parsed = parseCMap(text);
        if (parsed.map.size > 0) {
          cmapsByObjId.set(id, parsed);
          if (parsed.codeLen > mergedCodeLen) mergedCodeLen = parsed.codeLen;
          for (const [k, v] of parsed.map) {
            if (!mergedMap.has(k)) mergedMap.set(k, v);
          }
        }
      }
    }
    const fallbackCMap = { map: mergedMap, codeLen: mergedCodeLen };

    // 2. 构建 Font 对象 ID -> CMap 的映射
    const fontObjCMap = new Map();
    for (const [id, obj] of objects) {
      const tu = obj.dict.match(/\/ToUnicode\s+(\d+)\s+\d+\s+R/);
      if (tu) {
        const cm = cmapsByObjId.get(Number(tu[1]));
        if (cm) fontObjCMap.set(id, cm);
      }
    }

    // 解析字典中的 /Font 资源映射（如 /F1 12 0 R）
    function resolveFontResourceMap(dictText) {
      const map = new Map();
      let fontDict = dictText;
      const fontRef = dictText.match(/\/Font\s+(\d+)\s+\d+\s+R/);
      if (fontRef && objects.has(Number(fontRef[1]))) {
        fontDict = objects.get(Number(fontRef[1])).dict;
      } else {
        const inlineFont = dictText.match(/\/Font\s*<<([\s\S]*?)>>/);
        if (inlineFont) fontDict = inlineFont[1];
      }
      for (const fm of fontDict.matchAll(/\/([A-Za-z0-9_+.-]+)\s+(\d+)\s+\d+\s+R/g)) {
        const cm = fontObjCMap.get(Number(fm[2]));
        if (cm) map.set(fm[1], cm);
      }
      return map;
    }

    // 3. 按页面顺序收集所有内容流（/Type /Page）
    const pageObjects = [];
    for (const [, obj] of objects) {
      if (/\/Type\s*\/Page\b(?!s)/.test(obj.dict)) {
        pageObjects.push(obj);
      }
    }
    pageObjects.sort((a, b) => a.id - b.id);

    const pageTexts = [];
    const visitedStreams = new Set();
    for (const page of pageObjects) {
      let resDict = page.dict;
      const resRef = page.dict.match(/\/Resources\s+(\d+)\s+\d+\s+R/);
      if (resRef && objects.has(Number(resRef[1]))) {
        resDict = objects.get(Number(resRef[1])).dict;
      }
      const fontMaps = resolveFontResourceMap(resDict);

      const contentIds = [];
      const singleRef = page.dict.match(/\/Contents\s+(\d+)\s+\d+\s+R/);
      if (singleRef) {
        contentIds.push(Number(singleRef[1]));
      } else {
        const arrayRef = page.dict.match(/\/Contents\s*\[([\s\S]*?)\]/);
        if (arrayRef) {
          for (const r of arrayRef[1].matchAll(/(\d+)\s+\d+\s+R/g)) {
            contentIds.push(Number(r[1]));
          }
        }
      }

      const chunks = [];
      for (const cid of contentIds) {
        visitedStreams.add(cid);
        const cobj = objects.get(cid);
        if (!cobj?.streamBytes) continue;
        const streamText = bytesToLatin1(cobj.streamBytes);
        if (streamText.includes("BT")) {
          chunks.push(extractTextFromContentStream(streamText, fontMaps, fallbackCMap));
        }
      }
      if (chunks.length) {
        pageTexts.push(chunks.join("\n"));
      }
    }

    // 若未能从 Page 对象提取，回退扫描全部包含 BT/ET 的内容流
    if (!pageTexts.length) {
      const globalFontMaps = new Map();
      for (const [, obj] of objects) {
        for (const [k, v] of resolveFontResourceMap(obj.dict)) {
          if (!globalFontMaps.has(k)) globalFontMaps.set(k, v);
        }
      }
      for (const [id, obj] of objects) {
        if (visitedStreams.has(id) || !obj.streamBytes) continue;
        const streamText = bytesToLatin1(obj.streamBytes);
        if (streamText.includes("BT") && streamText.includes("ET") && !streamText.includes("begincmap")) {
          pageTexts.push(extractTextFromContentStream(streamText, globalFontMaps, fallbackCMap));
        }
      }
    }

    return cleanExtractedText(pageTexts.join("\n"));
  }

  function extractOleDocText(buffer) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    const decoder = new TextDecoder("utf-16le", { fatal: false });
    const raw = decoder.decode(bytes);
    // 定位正文起点（央行附件通常以 附件 / 一、 / 承办 / 地区 / 预约 开头）
    const anchors = ["附件3", "附件 3", "发行工作安排", "承办预约兑换工作", "预约安排"];
    let startIdx = -1;
    for (const anchor of anchors) {
      const idx = raw.indexOf(anchor);
      if (idx !== -1 && (startIdx === -1 || idx < startIdx)) {
        startIdx = Math.max(0, idx - 40);
      }
    }
    if (startIdx === -1) {
      // 兜底查找最长的连续中文与常见标点文本块
      const chineseBlocks = raw.match(/[\u4e00-\u9fff0-9A-Za-z，。、；：（）〔〕【】《》“”‘’—\-—\r\n\t\x07 ]{60,}/g) || [];
      if (!chineseBlocks.length) return "";
      chineseBlocks.sort((a, b) => b.length - a.length);
      return cleanExtractedText(chineseBlocks[0].replace(/\x07+/g, " "));
    }

    let slice = raw.slice(startIdx, startIdx + 24000);
    // 截断 Word/WPS 文档尾部域代码与二进制区
    const stopMarkers = [
      "MERGEFORMAT",
      "HYPERLINK",
      "欢迎公众查询并监督。",
      "欢迎公众查询并监督"
    ];
    for (const marker of stopMarkers) {
      const idx = slice.indexOf(marker);
      if (idx !== -1) {
        slice = marker.includes("欢迎公众")
          ? slice.slice(0, idx + marker.length)
          : slice.slice(0, idx);
        break;
      }
    }
    // 截断大段非中文/ASCII 二进制乱码
    const garbageMatch = slice.match(/[\u0400-\u0fff\ue000-\uf8ff]{6,}/);
    if (garbageMatch && garbageMatch.index > 100) {
      slice = slice.slice(0, garbageMatch.index);
    }
    // 单元格分隔符 \x07 与 \r 转成空格/换行
    const cleaned = slice
      .replace(/\x07{2,}/g, "\n")
      .replace(/\x07/g, " ")
      .replace(/\r/g, "\n")
      .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, " ");
    return cleanExtractedText(cleaned);
  }

  async function extractDocxText(buffer) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let pos = 0;
    while (pos + 30 < bytes.length) {
      if (view.getUint32(pos, true) !== 0x04034b50) {
        pos++;
        continue;
      }
      const method = view.getUint16(pos + 8, true);
      const compSize = view.getUint32(pos + 18, true);
      const nameLen = view.getUint16(pos + 26, true);
      const extraLen = view.getUint16(pos + 28, true);
      const nameBytes = bytes.subarray(pos + 30, pos + 30 + nameLen);
      const fileName = new TextDecoder("utf-8").decode(nameBytes);
      const dataStart = pos + 30 + nameLen + extraLen;
      const dataEnd = dataStart + compSize;
      if (fileName === "word/document.xml" && compSize > 0 && dataEnd <= bytes.length) {
        const comp = bytes.subarray(dataStart, dataEnd);
        const xmlBytes = method === 8 ? await inflateBytes(comp, "deflate-raw") : comp;
        const xml = new TextDecoder("utf-8").decode(xmlBytes);
        const text = xml
          .replace(/<\/w:p>/g, "\n")
          .replace(/<\/w:tc>/g, " ")
          .replace(/<[^>]+>/g, "")
          .replace(/&amp;/g, "&")
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .replace(/&quot;/g, "\"")
          .replace(/&nbsp;/g, " ");
        return cleanExtractedText(text);
      }
      pos = dataEnd > pos ? dataEnd : pos + 30;
    }
    return "";
  }

  function cleanExtractedText(text) {
    if (!text) return "";
    return text
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .replace(/\u00a0/g, " ")
      .replace(/\u3000/g, " ")
      .split("\n")
      .map(line => line.replace(/[ \t]+/g, " ").trim())
      // 仅过滤带横线修饰的页脚页码（例如 "— 3 —"、"- 2 -"），避免误删正文中的日期数字
      .filter(line => line && !/^[—\-–]+\s*\d{1,3}\s*[—\-–]+$/.test(line))
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  async function extractAttachmentText(buffer, filenameOrUrl) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    if (bytes.length < 8) return "";
    // 通过文件魔数优先识别格式
    if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) {
      return extractPdfText(bytes);
    }
    if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
      return extractOleDocText(bytes);
    }
    if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
      return extractDocxText(bytes);
    }
    const lower = String(filenameOrUrl || "").toLowerCase();
    if (lower.endsWith(".pdf")) return extractPdfText(bytes);
    if (lower.endsWith(".docx")) return extractDocxText(bytes);
    if (lower.endsWith(".doc") || lower.endsWith(".wps")) return extractOleDocText(bytes);
    return "";
  }

  const api = {
    extractPdfText,
    extractOleDocText,
    extractDocxText,
    extractAttachmentText,
    cleanExtractedText
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (globalScope) {
    globalScope.coinDocExtract = api;
  }
})(typeof self !== "undefined" ? self : globalThis);
