import { Description, Modal, Pagination, SearchField } from '@heroui/react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Category } from '@/bindings'
import { Solar } from '@/components/solar'
import { message } from '@/lib/ipc'
import { getPageNumbers } from '@/lib/pagination'
import { CategoryFormDialog } from './dialog'
import { useCategories, useCategoryMutation } from './queries'

function useDebounce(value: string) {
	const [result, set] = useState(value)
	useEffect(() => {
		const id = setTimeout(() => set(value), 250)
		return () => clearTimeout(id)
	}, [value])
	return result
}

const capitalize = (text: string) =>
	text.charAt(0).toUpperCase() + text.slice(1)

import type { Key } from '@heroui/react'
import {
	Button,
	Chip,
	Dropdown,
	Label,
	ListBox,
	Select,
	Separator,
	Table,
} from '@heroui/react'
import { format } from 'date-fns'
import { es } from 'date-fns/locale'
import { CopyableText } from '@/components/copyable-text'
import { SkeletonRows } from '@/components/loading-skeleton'

const INITIAL_VISIBLE_COLUMNS = ['name', 'status', 'createdAt', 'actions']

const columns = [
	{ name: 'ID', uid: 'id' },
	{ name: 'NOMBRE', uid: 'name' },
	{ name: 'DESCRIPCION', uid: 'description' },
	{ name: 'ESTADO', uid: 'status' },
	{ name: 'CREADA', uid: 'createdAt' },
	{ name: 'ACCIONES', uid: 'actions' },
]

export const CategoriesPage = ({
	scope,
	canWrite,
}: {
	scope: string
	canWrite: boolean
}) => {
	const [formOpen, setFormOpen] = useState(false)
	const openForm = useCallback(() => setFormOpen(true), [])
	const [selectedCategory, setSelectedCategory] = useState<Category | null>(
		null,
	)

	const [currentPage, setCurrentPage] = useState(1)
	const [search, setSearch] = useState('')
	const [pageSize, setPageSize] = useState(5)
	const [statusFilter, setStatusFilter] = useState<Key[]>([])
	const [visibleColumns, setVisibleColumns] = useState<Key[]>(
		INITIAL_VISIBLE_COLUMNS,
	)

	const { mutate, mutateAsync, error: writeError } = useCategoryMutation(scope)
	const toggleStatus = useCallback(
		({ id, isActive }: { id: string; isActive: boolean }) =>
			mutate({ Toggle: { id, active: isActive } }),
		[mutate],
	)
	const [deleting, setDeleting] = useState<Category | null>(null)

	const statusOptions = useMemo(
		() => [
			{ name: 'Activas', uid: 'active' },
			{ name: 'Inactivas', uid: 'inactive' },
		],
		[],
	)

	const headerColumns = useMemo(() => {
		return columns.filter((column) => visibleColumns.includes(column.uid))
	}, [visibleColumns])

	const selectedStatus = useMemo(() => {
		if (
			statusFilter.length === 0 ||
			statusFilter.length === statusOptions.length
		) {
			return undefined
		}

		return statusFilter.includes('active')
	}, [statusFilter, statusOptions.length])

	const debouncedSearch = useDebounce(search.trim())

	const {
		data: categoriesResult,
		isPending,
		error,
	} = useCategories(scope, {
		page: currentPage,
		pageSize,
		search: debouncedSearch,
		active: selectedStatus ?? null,
	})

	const categories = categoriesResult?.data ?? []
	const totalPages = categoriesResult?.totalPages ?? 1

	const handleCreate = useCallback(() => {
		setSelectedCategory(null)
		openForm()
	}, [openForm])

	const handleEdit = useCallback(
		(category: Category) => {
			setSelectedCategory(category)
			openForm()
		},
		[openForm],
	)

	useEffect(() => {
		if (!isPending && !error && currentPage > totalPages) {
			setCurrentPage(totalPages)
		}
	}, [currentPage, totalPages, isPending, error])

	const renderCell = useCallback(
		(category: Category, columnKey: Key) => {
			switch (columnKey) {
				case 'id':
					return (
						<CopyableText
							textToCopy={category.id}
							label={category.id.slice(0, 8)}
						/>
					)
				case 'name':
					return category.name
				case 'description':
					return category.description
				case 'status':
					return (
						<Chip color={category.isActive ? 'success' : 'danger'}>
							<span className="size-1.5 rounded-full bg-current" />
							<Chip.Label>
								{category.isActive ? 'Activa' : 'Inactiva'}
							</Chip.Label>
						</Chip>
					)
				case 'createdAt':
					return (
						<span className="text-sm text-muted">
							{capitalize(
								format(new Date(category.createdAt), 'MMM dd, yyyy', {
									locale: es,
								}),
							)}
						</span>
					)
				case 'actions':
					return (
						<div className="flex justify-end">
							<Dropdown>
								<Button isDisabled={!canWrite} isIconOnly variant="tertiary">
									<Solar name="menu-dots-bold" className="rotate-90" />
								</Button>
								<Dropdown.Popover>
									<Dropdown.Menu
										onAction={(key) => {
											switch (key) {
												case 'edit':
													handleEdit(category)
													break
												case 'toggle':
													toggleStatus({
														id: category.id,
														isActive: !category.isActive,
													})
													break
												case 'delete':
													setDeleting(category)
													break
												default:
													break
											}
										}}
									>
										<Dropdown.Section>
											<Dropdown.Item id="edit">
												<Solar name="pen-linear" className="text-muted" />
												<Label>Editar</Label>
											</Dropdown.Item>

											<Dropdown.Item id="toggle">
												{category.isActive ? (
													<Solar
														name="minus-square-linear"
														className="text-muted"
													/>
												) : (
													<Solar
														name="check-square-linear"
														className="text-muted"
													/>
												)}
												<Label>
													{category.isActive ? 'Desactivar' : 'Activar'}
												</Label>
											</Dropdown.Item>
										</Dropdown.Section>

										<Separator />

										<Dropdown.Section>
											<Dropdown.Item id="delete" variant="danger">
												<Solar
													name="trash-bin-trash-linear"
													className="text-danger"
												/>
												<div className="flex flex-col">
													<Label>Eliminar</Label>
													<Description>Esto no se puede deshacer</Description>
												</div>
											</Dropdown.Item>
										</Dropdown.Section>
									</Dropdown.Menu>
								</Dropdown.Popover>
							</Dropdown>
						</div>
					)
				default:
					return ''
			}
		},
		[handleEdit, toggleStatus, canWrite],
	)

	const topContent = useMemo(() => {
		return (
			<div className="flex items-center justify-between">
				<div className="flex gap-3 items-center">
					<SearchField
						value={search}
						onChange={(value) => {
							setSearch(value)
							setCurrentPage(1)
						}}
					>
						<SearchField.Group>
							<SearchField.SearchIcon>
								<Solar name="magnifer-outline" className="text-default-400" />
							</SearchField.SearchIcon>
							<SearchField.Input placeholder="Buscar..." />
							<SearchField.ClearButton />
						</SearchField.Group>
					</SearchField>

					<Select
						variant="secondary"
						selectionMode="multiple"
						placeholder="Filtros"
						value={statusFilter}
						onChange={(keys) => {
							setStatusFilter(Array.isArray(keys) ? keys : [])
							setCurrentPage(1)
						}}
					>
						<Select.Trigger className="w-24">
							<Select.Value>Filtros</Select.Value>
							<Select.Indicator className="rotate-0!">
								<Solar name="filter-linear" />
							</Select.Indicator>
						</Select.Trigger>
						<Select.Popover>
							<ListBox selectionMode="multiple">
								{statusOptions.map((status) => (
									<ListBox.Item
										key={status.uid}
										id={status.uid}
										textValue={status.name}
									>
										{status.name}
										<ListBox.ItemIndicator />
									</ListBox.Item>
								))}
							</ListBox>
						</Select.Popover>
					</Select>

					<Select
						variant="secondary"
						selectionMode="multiple"
						placeholder="Columnas"
						value={visibleColumns}
						onChange={(value) => {
							if (Array.isArray(value) && value.length) setVisibleColumns(value)
						}}
					>
						<Select.Trigger className="w-28">
							<Select.Value>Columnas</Select.Value>
							<Select.Indicator className="rotate-0!">
								<Solar name="pause-linear" />
							</Select.Indicator>
						</Select.Trigger>
						<Select.Popover>
							<ListBox selectionMode="multiple">
								{columns.map((column) => (
									<ListBox.Item
										key={column.uid}
										id={column.uid}
										textValue={column.name}
									>
										{column.name}
										<ListBox.ItemIndicator />
									</ListBox.Item>
								))}
							</ListBox>
						</Select.Popover>
					</Select>
				</div>

				<Button
					className="bg-foreground text-background"
					isDisabled={!canWrite}
					onPress={handleCreate}
				>
					<Solar name="add-circle-bold" className="size-5" />
					Agregar categoría
				</Button>
			</div>
		)
	}, [
		search,
		statusFilter,
		statusOptions,
		visibleColumns,
		handleCreate,
		canWrite,
	])

	return (
		<div className="space-y-4">
			{topContent}
			{(error || writeError) && (
				<p role="alert" className="text-danger">
					{message(error || writeError)}
				</p>
			)}

			<Table>
				<Table.ScrollContainer>
					<Table.Content>
						<Table.Header className="sticky top-0 z-10 bg-surface-secondary">
							{headerColumns.map((column, index) => {
								const isLast = index === headerColumns.length - 1

								return (
									<Table.Column
										key={column.uid}
										id={column.uid}
										isRowHeader={column.uid === 'name'}
									>
										<div
											className={`flex items-center gap-1 ${isLast && 'justify-end'}`}
										>
											{column.name}
										</div>
									</Table.Column>
								)
							})}
						</Table.Header>
						<Table.Body
							renderEmptyState={() =>
								isPending ? (
									<SkeletonRows
										label="Cargando categorías"
										widths={headerColumns.map((column) =>
											column.uid === 'name' || column.uid === 'description'
												? 85
												: 60,
										)}
										rows={4}
									/>
								) : (
									<p className="py-4 text-center text-sm text-muted">
										No hay categorías
									</p>
								)
							}
						>
							{categories.map((item) => (
								<Table.Row id={String(item.id)} key={item.id}>
									{headerColumns.map((column) => (
										<Table.Cell key={column.uid}>
											{renderCell(item, column.uid)}
										</Table.Cell>
									))}
								</Table.Row>
							))}
						</Table.Body>
					</Table.Content>
				</Table.ScrollContainer>
			</Table>

			<div className="flex justify-between items-center">
				<Pagination size="sm">
					<Pagination.Content>
						<Pagination.Item>
							<Pagination.Previous
								isDisabled={currentPage === 1}
								onPress={() => setCurrentPage((p) => p - 1)}
							>
								<Pagination.PreviousIcon />
							</Pagination.Previous>
						</Pagination.Item>
						{getPageNumbers({ totalPages, currentPage }).map(
							(p, index, pages) =>
								p === 'ellipsis' ? (
									<Pagination.Item
										key={`ellipsis-${pages[index - 1]}-${pages[index + 1]}`}
									>
										<Pagination.Ellipsis />
									</Pagination.Item>
								) : (
									<Pagination.Item key={p}>
										<Pagination.Link
											isActive={p === currentPage}
											onPress={() => setCurrentPage(p)}
										>
											{p}
										</Pagination.Link>
									</Pagination.Item>
								),
						)}
						<Pagination.Item>
							<Pagination.Next
								isDisabled={currentPage >= totalPages}
								onPress={() => setCurrentPage((p) => p + 1)}
							>
								<Pagination.NextIcon />
							</Pagination.Next>
						</Pagination.Item>
					</Pagination.Content>
				</Pagination>

				<div className="flex items-center gap-2">
					<Select
						variant="secondary"
						placeholder=""
						value={String(pageSize)}
						onChange={(value) => {
							setCurrentPage(1)
							setPageSize(Number(value))
						}}
					>
						<Select.Trigger className="w-max bg-transparent!">
							<span className="pr-2 text-muted">Elementos por página</span>
							<Select.Value className="pr-1" />
							<Select.Indicator>
								<Solar name="sort-vertical-linear" />
							</Select.Indicator>
						</Select.Trigger>
						<Select.Popover>
							<ListBox>
								<ListBox.Item id="5" textValue="5">
									5
									<ListBox.ItemIndicator />
								</ListBox.Item>
								<ListBox.Item id="10" textValue="10">
									10
									<ListBox.ItemIndicator />
								</ListBox.Item>
								<ListBox.Item id="20" textValue="20">
									20
									<ListBox.ItemIndicator />
								</ListBox.Item>
							</ListBox>
						</Select.Popover>
					</Select>

					<Separator orientation="vertical" className="my-2 mr-2" />

					<Button
						variant="secondary"
						isDisabled={currentPage === 1}
						onPress={() => setCurrentPage((p) => p - 1)}
					>
						Anterior
					</Button>

					<Button
						variant="secondary"
						isDisabled={currentPage >= totalPages}
						onPress={() => setCurrentPage((p) => p + 1)}
					>
						Siguiente
					</Button>
				</div>
			</div>

			<Modal
				isOpen={Boolean(deleting)}
				onOpenChange={(open) => {
					if (!open) setDeleting(null)
				}}
			>
				<Modal.Backdrop>
					<Modal.Container>
						<Modal.Dialog className="bg-background">
							<Modal.Header>
								<Modal.Heading>Eliminar categoría</Modal.Heading>
								<Modal.CloseTrigger />
							</Modal.Header>
							<Modal.Body>
								<p>
									¿Eliminar «{deleting?.name}»? Esta acción no se puede
									deshacer.
								</p>
							</Modal.Body>
							<Modal.Footer>
								<Button variant="ghost" onPress={() => setDeleting(null)}>
									Cancelar
								</Button>
								<Button
									variant="danger"
									onPress={() => {
										if (deleting)
											mutate(
												{ Delete: { id: deleting.id } },
												{ onSuccess: () => setDeleting(null) },
											)
									}}
								>
									Eliminar
								</Button>
							</Modal.Footer>
						</Modal.Dialog>
					</Modal.Container>
				</Modal.Backdrop>
			</Modal>
			<CategoryFormDialog
				open={formOpen}
				onOpenChange={setFormOpen}
				category={selectedCategory}
				save={mutateAsync}
			/>
		</div>
	)
}
