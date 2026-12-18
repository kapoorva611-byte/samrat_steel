import express from "express";
import { brandsRouter } from "./modules/catalogue/brands.routes.js";
import { categoriesRouter } from "./modules/catalogue/categories.routes.js";
import { productsRouter } from "./modules/catalogue/products.routes.js";
import { godownsRouter } from "./modules/inventory/godowns.routes.js";
import { stockRouter } from "./modules/inventory/stock.routes.js";
import { dashboardRouter } from "./modules/dashboard/dashboard.routes.js";
import { variantsRouter } from "./modules/catalogue/variants.routes.js";
import { errorHandler } from "./middleware/errorHandler.js";

export const app = express();

app.use(express.json());

app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});


app.use("/api/brands", brandsRouter);
app.use("/api/categories", categoriesRouter);
app.use("/api/products", productsRouter);
app.use("/api/godowns", godownsRouter);
app.use("/api/stock", stockRouter);
app.use("/api/dashboard", dashboardRouter);
app.use("/api/variants", variantsRouter);

app.use((_req, res) => {
  res.status(404).json({ error: "Route not found" });
});

app.use(errorHandler);
