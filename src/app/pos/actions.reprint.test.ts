import { beforeEach, describe, expect, test, vi } from "vitest"

const mocks = vi.hoisted(() => ({
    access: vi.fn(), event: vi.fn(), device: vi.fn(), session: vi.fn(), find: vi.fn(),
    sort: vi.fn(), limit: vi.fn(), update: vi.fn(), route: vi.fn()
}))
vi.mock("@/lib/mongoose", () => ({ default: vi.fn() }))
vi.mock("@/lib/pos-access", () => ({ ensurePosAccess: mocks.access }))
vi.mock("@/models/Event", () => ({ default: { exists: mocks.event } }))
vi.mock("@/models/PosDevice", () => ({ default: { exists: mocks.device } }))
vi.mock("@/models/CashSession", () => ({ default: { findOne: mocks.session } }))
vi.mock("@/models/Order", () => ({ default: { find: mocks.find, updateOne: mocks.update } }))
vi.mock("@/lib/printer", () => ({ PrinterService: { routeOrderToPrinters: mocks.route } }))

import { listRecentPaidOrders, reprintRecentPaidOrder } from "./actions"

const context = { eventId: "a".repeat(24), posDeviceId: "b".repeat(24), cashSessionId: "c".repeat(24) }
const request = { ...context, orderId: "d".repeat(24) }

describe("Ristampa rapida POS", () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.access.mockResolvedValue({ ok: true })
        mocks.event.mockResolvedValue(true)
        mocks.device.mockResolvedValue(true)
        const project = (value: unknown) => ({ select: () => ({ lean: async () => value }) })
        mocks.session.mockReturnValue({ sort: () => project({ _id: context.cashSessionId, isTest: true }) })
        mocks.find.mockReturnValue({ sort: mocks.sort })
        mocks.sort.mockReturnValue({ limit: mocks.limit })
        mocks.limit.mockReturnValue(project([{ _id: request.orderId, pickupNumber: 8, paidAt: new Date(0),
            customer: { table: "2" }, totalAmount: 5 }]))
        mocks.update.mockResolvedValue({ modifiedCount: 1 })
        mocks.route.mockResolvedValue([true, true])
    })

    test("seleziona i tre pagamenti più recenti della cassa e della sessione", async () => {
        expect(await listRecentPaidOrders(context)).toMatchObject({
            success: true, orders: [{ code: "8", customer: "Tavolo 2", total: 5 }]
        })
        expect(mocks.find).toHaveBeenCalledWith({ ...context, status: "PAID" })
        expect(mocks.sort).toHaveBeenCalledWith({ paidAt: -1, _id: -1 })
        expect(mocks.limit).toHaveBeenCalledWith(3)
    })

    test("rifiuta accesso negato, evento inattivo, dispositivo errato, sessione cambiata e ordine uscito dalla lista", async () => {
        mocks.access.mockResolvedValueOnce({ ok: false, error: "Accesso negato" })
        expect((await reprintRecentPaidOrder(request)).success).toBe(false)
        expect(mocks.event).not.toHaveBeenCalled()
        mocks.event.mockResolvedValueOnce(false)
        expect((await reprintRecentPaidOrder(request)).success).toBe(false)
        mocks.device.mockResolvedValueOnce(false)
        expect((await reprintRecentPaidOrder(request)).success).toBe(false)
        expect((await reprintRecentPaidOrder({ ...request, cashSessionId: "f".repeat(24) })).success).toBe(false)
        expect((await reprintRecentPaidOrder({ ...request, orderId: "other" })).success).toBe(false)
        expect(mocks.update).not.toHaveBeenCalled()
        expect(mocks.route).not.toHaveBeenCalled()
    })

    test("blocca invii concorrenti e rilascia solo il proprio blocco", async () => {
        mocks.update.mockResolvedValueOnce({ modifiedCount: 0 })
        expect((await reprintRecentPaidOrder(request)).success).toBe(false)
        expect(mocks.route).not.toHaveBeenCalled()
        expect(await reprintRecentPaidOrder(request)).toEqual({ success: true, sent: 2 })
        expect(mocks.route).toHaveBeenCalledWith(request.orderId, context.posDeviceId, "CASHIER_ONLY")
        expect(mocks.update.mock.calls[1][0]).toEqual({
            ...context, _id: request.orderId, status: "PAID",
            $or: [{ posReprintUntil: null }, { posReprintUntil: { $lte: expect.any(Date) } }]
        })
        expect(mocks.update.mock.calls[2][0]).toEqual({ _id: request.orderId, posReprintUntil: mocks.update.mock.calls[1][1].$set.posReprintUntil })
    })

    test("segnala esiti parziali e assenza di documenti", async () => {
        mocks.route.mockResolvedValueOnce([true, false]).mockResolvedValueOnce([])
        expect(await reprintRecentPaidOrder(request)).toMatchObject({ success: false, error: expect.stringContaining("1 di 2") })
        expect((await reprintRecentPaidOrder(request)).success).toBe(false)
        expect(mocks.update).toHaveBeenCalledTimes(4)
    })
})
