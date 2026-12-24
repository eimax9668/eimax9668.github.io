if (!CSS.supports("word-break", "auto-phrase")) {
  const { loadDefaultJapaneseParser } = await import(
    "https://esm.sh/budoux@0.6.2"
  );

  const parser = loadDefaultJapaneseParser();

  document.querySelectorAll(".blog_h1").forEach((title) => {
    const fragment = document.createDocumentFragment();

    parser.parse(title.textContent).forEach((phrase, index) => {
      if (index > 0) {
        fragment.append(document.createElement("wbr"));
      }
      fragment.append(document.createTextNode(phrase));
    });

    title.replaceChildren(fragment);
  });
}
