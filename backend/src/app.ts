import express from "express";
import { brandsRouter } from "./modules/catalogue/brands.routed.js";
import { categoriesRouter } from "./modules/catalogue/categories.routes.js";
import { productsRouter } from "./modules/catalogue/products.routes.js";
import { godownsRouter } from "./modules/catalogue/godowns.routes.js";

export const app = express();

app.use(express.json());

app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});


app.use("/api/brands", brandsRouter);
app.use("/api/categories", categoriesRouter);
app.use("/api/products", productsRouter);
app.use("/api/godowns", godownsRouter);
