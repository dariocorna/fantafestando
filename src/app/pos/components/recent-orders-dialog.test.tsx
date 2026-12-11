import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, expect, test, vi } from "vitest"
import { RecentOrdersDialog } from "./recent-orders-dialog"

const { list, print } = vi.hoisted(() => ({ list: vi.fn(), print: vi.fn() }))
vi.mock("../actions", () => ({ listRecentPaidOrders: list, reprintRecentPaidOrder: print }))

const context = { eventId: "event", posDeviceId: "pos", cashSessionId: "session" }

beforeEach(() => {
    vi.clearAllMocks()
    list.mockResolvedValue({ success: true, orders: [
        { id: "order", code: "42", total: 15, customer: "Mario", paidAt: new Date(0).toISOString() }
    ] })
})

test("chiede conferma e mostra l’esito solo per l’ordine scelto", async () => {
    print.mockResolvedValue({ success: true, sent: 2 })
    render(<RecentOrdersDialog {...context} onClose={vi.fn()} />)
    fireEvent.click(await screen.findByRole("button", { name: "Stampa ordine #42" }))
    fireEvent.click(screen.getByText("Annulla"))
    expect(print).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Stampa ordine #42" }))
    fireEvent.click(screen.getByText("Conferma ristampa"))
    expect(await screen.findByRole("status")).toHaveTextContent("Ordine #42 inviato")
    expect(print).toHaveBeenCalledWith({ ...context, orderId: "order" })
})

test("ricarica gli ordini alla riapertura e gestisce lista vuota ed errore", async () => {
    list.mockResolvedValueOnce({ success: true, orders: [] }).mockResolvedValueOnce({ success: false, error: "Cassa chiusa" })
    const first = render(<RecentOrdersDialog {...context} onClose={vi.fn()} />)
    expect(await screen.findByText(/Nessun ordine pagato/)).toBeVisible()
    first.unmount()
    render(<RecentOrdersDialog {...context} onClose={vi.fn()} />)
    expect(await screen.findByText("Cassa chiusa")).toBeVisible()
    expect(list).toHaveBeenCalledTimes(2)
    expect(print).not.toHaveBeenCalled()
})
