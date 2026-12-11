import { expect, test } from "@playwright/test";
import mongoose from "mongoose";
import { cleanupEventArtifactsByName, ensureDbConnection } from "./utils/db";
import {
    completeCashOrder, createActiveEventWithCatalogDirect, createVirtualPrinterDirect,
    openPosAndSelectDevice, uniqueSuffix
} from "./utils/fixtures";

test("ristampa gli ultimi tre pagamenti solo in cassa, anche in TEST e dopo il refresh", async ({ page }) => {
    const eventName = `Ristampa ${uniqueSuffix()}`;
    const id = () => new mongoose.Types.ObjectId();
    try {
        await page.setViewportSize({ width: 1280, height: 800 });
        await ensureDbConnection();
        const db = mongoose.connection.db!;
        const fixture = await createActiveEventWithCatalogDirect(eventName, "Bar", [{ name: "Bibita", price: "3" }]);
        const eventId = new mongoose.Types.ObjectId(fixture.eventId);
        const cashier = await createVirtualPrinterDirect({ eventName, printerName: "Cassa" });
        const kitchen = await createVirtualPrinterDirect({ eventName, printerName: "Bar", type: "KITCHEN", emulatorSlot: 2 });
        const printerId = new mongoose.Types.ObjectId(cashier.printerId);
        const posDeviceId = id(), cashSessionId = id(), cashBoxId = id();
        await db.collection("categories").updateOne({ eventId }, { $set: {
            printerId: new mongoose.Types.ObjectId(kitchen.printerId), printKitchenCopyAtCashier: true
        } });
        await db.collection("peripherals").insertOne({ _id: cashBoxId, eventId, name: "Contanti", type: "CASH_BOX", config: {} });
        await db.collection("posdevices").insertOne({ _id: posDeviceId, eventId, name: "Banco", printerId, cashBoxId });
        await db.collection("cashsessions").insertOne({
            _id: cashSessionId, eventId, posDeviceId, status: "OPEN", isTest: true, openedAt: new Date(), openingFloatAmount: 0
        });
        await openPosAndSelectDevice(page, "Banco");
        const menu = page.getByTestId("pos-desktop-cash-menu-trigger");
        await expect(menu).toContainText("TEST");
        await completeCashOrder(page, "Bibita");
        const orders = db.collection("orders");
        const sale = (await orders.findOne({ eventId, status: "PAID" }))!;
        await orders.insertMany([1, 2, 3].map(number => ({
            ...sale, _id: id(), pickupNumber: number, paidAt: new Date(sale.paidAt.getTime() - number * 1000)
        })));
        const paid = await orders.find({ eventId, status: "PAID" }).sort({ paidAt: -1, _id: -1 }).toArray();
        expect(paid).toHaveLength(4);
        const last = paid[0];
        const jobs = db.collection("printjobs");
        const original = await jobs.find({ orderId: last._id }).toArray();
        expect(original.filter(job => job.printType === "KITCHEN_ORDER")).toHaveLength(2);
        await orders.insertMany([
            { ...last, _id: id(), pickupNumber: 99995, cashSessionId: id(), paidAt: new Date() },
            { ...last, _id: id(), pickupNumber: 99996, posDeviceId: id(), paidAt: new Date() }
        ]);
        await page.reload();
        await expect(menu).toContainText("APERTA");
        await page.getByRole("button", { name: /Bibita/ }).first().click();
        await menu.click();
        await page.getByRole("button", { name: "Ristampa ultimi ordini" }).click();
        const dialog = page.getByRole("dialog", { name: "Ristampa ultimi ordini" });
        const buttons = dialog.getByRole("button", { name: /Stampa ordine/ });
        await expect(buttons).toHaveCount(3);
        for (const [index, order] of paid.slice(0, 3).entries()) {
            const number = order.pickupNumber ?? order._id.toString().slice(-4).toUpperCase();
            await expect(buttons.nth(index)).toHaveAccessibleName(`Stampa ordine #${number}`);
        }
        await buttons.first().click();
        await dialog.getByText("Annulla").click();
        expect(await jobs.countDocuments({ orderId: last._id })).toBe(original.length);
        for (const count of [1, 2]) {
            await buttons.first().click();
            await dialog.getByText("Conferma ristampa").click();
            await expect(dialog.getByRole("status")).toContainText("inviato alla stampante");
            const copies = await jobs.find({ orderId: last._id, source: "POS_REPRINT" }).sort({ _id: 1 }).toArray();
            expect(copies).toHaveLength(count * 2);
            expect(copies.slice(-2).map(job => job.printType)).toEqual(["CASHIER_SUMMARY", "CUSTOMER_ORDER"]);
            for (const job of copies) {
                expect(job.status).toBe("SENT");
                expect(job.printerId).toEqual(printerId);
                expect(job.document).toEqual(original.find(o => o.printType === job.printType)?.document);
            }
        }
        await page.keyboard.press("Escape");
        await expect(page.getByRole("button", { name: "PAGA ORA", exact: true })).toBeEnabled();
        await page.setViewportSize({ width: 390, height: 844 });
        await page.getByRole("button", { name: /Cassa aperta/ }).click();
        await page.getByRole("button", { name: "Ristampa ultimi ordini" }).click();
        await expect(buttons).toHaveCount(3);
        await db.collection("printers").updateOne({ _id: printerId }, { $set: { isVirtual: false, port: 1 } });
        await buttons.first().click();
        const response = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/pos"));
        await dialog.getByText("Conferma ristampa").click();
        await (await response).finished();
        await expect(dialog.getByRole("status")).toContainText("Ristampa incompleta");
        expect(await jobs.countDocuments({ orderId: last._id, printType: "KITCHEN_ORDER" })).toBe(2);
        expect(await orders.findOne({ _id: last._id })).toEqual(last);
    } finally {
        await cleanupEventArtifactsByName(eventName);
    }
});
