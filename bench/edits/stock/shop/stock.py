class Stock:
    def __init__(self, items=None):
        self.items = dict(items or {})
        self.history = []

    def count(self, name):
        return self.items.get(name, 0)

    def add(self, name, n=1):
        if n <= 0:
            raise ValueError("n has to be above 0")
        self.items[name] = self.count(name) + n
        self.history.append(("add", name, n))

    def take(self, name, n=1):
        left = self.count(name)
        self.items[name] = left - n
        self.history.append(("take", name, n))
        return n

    def take_all(self, order):
        for name, n in order.items():
            self.take(name, n)
        return sum(order.values())

    def low(self, limit=5):
        out = []
        for name, n in self.items.items():
            if n < limit:
                out.append(name)
        return out
