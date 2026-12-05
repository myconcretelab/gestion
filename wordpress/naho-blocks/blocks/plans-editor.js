wp.blocks.registerBlockType("naho/plans", {
  apiVersion: 3,
  title: "Forfaits Naho",
  icon: "list-view",
  category: "widgets",
  edit: function () {
    return wp.element.createElement(
      "div",
      wp.blockEditor.useBlockProps(),
      "Les forfaits actifs sont chargés depuis Naho à l’affichage de la page."
    );
  },
  save: function () {
    return null;
  },
});
